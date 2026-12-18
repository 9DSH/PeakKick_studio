export function createAgentBus() {
  const messages = [];
  return {
    send(message) {
      const entry = {
        id: message.id || `msg-${messages.length + 1}`,
        from: message.from,
        to: message.to,
        type: message.type,
        moments: message.moments || [],
        payload: message.payload || {},
        timestamp: messages.length
      };
      messages.push(entry);
      return entry;
    },
    list() {
      return structuredClone(messages);
    },
    clear() {
      messages.length = 0;
    }
  };
}
