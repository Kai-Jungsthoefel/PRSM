// Läuft im Audio-Thread: sammelt die Mikrofon-Samples und schickt sie in Blöcken an die Seite.
// Absichtlich eine eigene Datei: Die Content-Security-Policy lässt Worklets nur von 'self' zu.
const BLOCK = 2048;

class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(BLOCK);
    this.n = 0;
    // „flush“: Rest des Blocks herausgeben und das Ende melden
    this.port.onmessage = () => {
      const rest = this.buf.slice(0, this.n);
      this.n = 0;
      this.port.postMessage(rest, [rest.buffer]);
      this.port.postMessage('flushed');
    };
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buf[this.n++] = channel[i];
        if (this.n === BLOCK) {
          const full = this.buf;
          this.port.postMessage(full, [full.buffer]);
          this.buf = new Float32Array(BLOCK);
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('prsm-recorder', RecorderProcessor);
