import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { promises as fs } from 'node:fs';
import path from 'node:path';

function isLoopback(address = '') {
  return address === '::1' || address === '127.0.0.1' ||
    address === '::ffff:127.0.0.1' || address.startsWith('::ffff:127.');
}

function localSoundStorage() {
  let projectRoot = process.cwd();

  const respond = (res, status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };

  return {
    name: 'peakkick-local-sound-storage',
    configureServer(server) {
      projectRoot = server.config.root;
      const soundRoot = path.resolve(projectRoot, 'sound');

      server.middlewares.use(async (req, res, next) => {
        let url;
        try {
          url = new URL(req.url || '/', 'http://localhost');
        } catch {
          return next();
        }
        if (!url.pathname.startsWith('/__peakkick_sound')) return next();

        const host = String(req.headers.host || '').split(':')[0].replace(/^\[|\]$/g, '');
        if (!isLoopback(req.socket.remoteAddress) ||
            !['localhost', '127.0.0.1', '::1'].includes(host)) {
          return respond(res, 403, { error: 'Local project sound storage only.' });
        }
        if (req.headers.origin) {
          try {
            const originHost = new URL(req.headers.origin).host;
            if (originHost !== req.headers.host) return respond(res, 403, { error: 'Cross-origin request rejected.' });
          } catch {
            return respond(res, 403, { error: 'Invalid request origin.' });
          }
        }

        if (url.pathname === '/__peakkick_sound/status' && req.method === 'GET') {
          return respond(res, 200, {
            projectName: path.basename(projectRoot),
            soundName: 'sound',
            permission: 'granted',
            mode: 'vite-local'
          });
        }

        const encodedName = url.pathname.slice('/__peakkick_sound/'.length);
        let fileName;
        try {
          fileName = decodeURIComponent(encodedName);
        } catch {
          return respond(res, 400, { error: 'Invalid sample filename.' });
        }
        if (!/^[a-zA-Z0-9._-]+$/.test(fileName) || fileName === '.' || fileName === '..') {
          return respond(res, 400, { error: 'Invalid sample filename.' });
        }
        const filePath = path.resolve(soundRoot, fileName);
        if (path.dirname(filePath) !== soundRoot) return respond(res, 400, { error: 'Invalid sample path.' });

        if (req.method === 'POST') {
          const declaredSize = Number(req.headers['content-length'] || 0);
          if (declaredSize > 4 * 1024 * 1024) return respond(res, 413, { error: 'Sound sample exceeds 4 MB.' });
          const chunks = [];
          let size = 0;
          try {
            for await (const chunk of req) {
              size += chunk.length;
              if (size > 4 * 1024 * 1024) return respond(res, 413, { error: 'Sound sample exceeds 4 MB.' });
              chunks.push(chunk);
            }
            await fs.mkdir(soundRoot, { recursive: true });
            await fs.writeFile(filePath, Buffer.concat(chunks));
            return respond(res, 201, { saved: fileName });
          } catch (error) {
            return respond(res, 500, { error: `Could not save sound file: ${error.message}` });
          }
        }

        if (req.method === 'GET') {
          try {
            const data = await fs.readFile(filePath);
            const extension = path.extname(fileName).toLowerCase();
            const types = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.webm': 'audio/webm' };
            res.statusCode = 200;
            res.setHeader('Content-Type', types[extension] || 'application/octet-stream');
            res.setHeader('Content-Length', data.length);
            return res.end(data);
          } catch (error) {
            return respond(res, error.code === 'ENOENT' ? 404 : 500, { error: 'Sound file not found.' });
          }
        }

        if (req.method === 'DELETE') {
          try {
            await fs.unlink(filePath);
            res.statusCode = 204;
            return res.end();
          } catch (error) {
            if (error.code === 'ENOENT') {
              res.statusCode = 204;
              return res.end();
            }
            return respond(res, 500, { error: `Could not delete sound file: ${error.message}` });
          }
        }

        res.setHeader('Allow', 'GET, POST, DELETE');
        return respond(res, 405, { error: 'Method not allowed.' });
      });
    }
  };
}

function openAIKeyGuard(env) {
  return {
    name: 'peakkick-openai-key-guard',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith('/openai/')) return next();
        if (env.OPENAI_API_KEY) return next();
        res.statusCode = 503;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: { message: 'Set OPENAI_API_KEY in .env and restart the Vite dev server.' } }));
      });
    }
  };
}

// The PitchAPI key is read from the .env file and added by the dev server, so it never reaches the browser.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), localSoundStorage(), openAIKeyGuard(env)],
    server: {
      proxy: {
        '/pitchapi': {
          target: 'https://api.pitchapi.dev',
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/pitchapi/, ''),
          headers: { 'X-API-KEY': env.PITCHAPI_KEY || '' },
        },
        '/openai': {
          target: 'https://api.openai.com',
          changeOrigin: true,
          rewrite: (p) => p.replace(/^\/openai/, ''),
          headers: env.OPENAI_API_KEY
            ? { Authorization: `Bearer ${env.OPENAI_API_KEY}` }
            : {},
        },
      },
    },
  };
});
