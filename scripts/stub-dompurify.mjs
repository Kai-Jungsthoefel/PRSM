// Ersatz für DOMPurify in Node-Tests (dort gibt es kein DOM).
export default { addHook() {}, sanitize: (html) => html };
