/** Calls area public API: queue + call blocks, outcome saving, history, facility detail, dial log, metrics, handoffs. */
export {
  computeQueue,
  getQueue,
  activeBlockFor,
  isStaleBlock,
  startOrResumeBlock,
  skipInBlock,
  reorderBlock,
  endBlock,
  scopeParam,
  startBlockSchema,
  skipSchema,
  reorderSchema,
  type QueueOptions,
} from "./queue";
export { saveCall, saveCallSchema, type ParsedSaveCall } from "./save";
export { activityViews, activityView } from "./activity";
export {
  getFacilityDetail,
  contactViews,
  upsertFacilityContact,
  upsertContactSchema,
  updateRouteStatus,
  updateRouteSchema,
  setOrganizationDnc,
  dncSchema,
  logDial,
  dialSchema,
} from "./facility";
export { computeMetrics, parseRange, median } from "./metrics";
export {
  listHandoffs,
  getHandoff,
  updateHandoff,
  updateHandoffSchema,
  handoffCopyText,
  handoffsCsv,
  csvFileName,
  buildHandoffFields,
  blankHandoffFields,
  HANDOFF_KEYS,
} from "./handoffs";
export { retirePairing, retireNumber, retireRoute, restoreRoute, restoreNumber } from "./retire";
export { sdrName, sdrCallbackNumber, readBody, parseWith } from "./common";
export { buildCallPrep, callRouteFor, type CallPrepOptions } from "./prep";
export { getCallsStart } from "./start";
export { researchToVerifyFor } from "./handoffs";
