import { parentPort, workerData } from "node:worker_threads";
import { extractUploadedBinary } from "./workspace-extract.js";

parentPort!.postMessage(await extractUploadedBinary(workerData, false));
