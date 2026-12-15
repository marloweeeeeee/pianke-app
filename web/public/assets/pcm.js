// Capture in short batches. The graph outputs silence and never monitors the mic.
class Capture extends AudioWorkletProcessor {
  data = new Float32Array(256);
  offset = 0;
  process(inputs) {
    const samples = inputs[0][0];
    if (samples)
      for (const sample of samples) {
        this.data[this.offset++] = sample;
        if (this.offset === this.data.length) {
          this.port.postMessage(this.data);
          this.offset = 0;
        }
      }
    return true;
  }
}
registerProcessor("capture", Capture);
