/* Module worker: runs the sketch engine off the main thread so sliders stay smooth. */
import { convertToSketch, autoSteps } from "../shared/sketch.js";

self.onmessage = (event) => {
  const { jobId, kind, rgba, config } = event.data || {};
  try {
    if (kind === "sketch") {
      const gray = convertToSketch(rgba, config);
      self.postMessage({ jobId, gray }, [gray.data.buffer]);
    } else if (kind === "steps") {
      const stages = autoSteps(rgba).map((stage) => stage.gray);
      self.postMessage({ jobId, stages }, stages.map((g) => g.data.buffer));
    } else {
      throw new Error("Unknown job: " + kind);
    }
  } catch (err) {
    self.postMessage({ jobId, error: String((err && err.message) || err) });
  }
};
