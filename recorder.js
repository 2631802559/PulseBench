'use strict';
class PulseRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const pair=inputs[0];
    if(pair?.length)this.port.postMessage(pair);
    return true;
  }
}
registerProcessor('pulse-recorder',PulseRecorder);
