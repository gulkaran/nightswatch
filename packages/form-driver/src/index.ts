export { type Actuator, type FileRef, domActuator } from "./actuator.js";
export {
  BOARD_LAYOUTS,
  type BoardLayout,
  type ConfirmationMarker,
  type FileUploadLayout,
  type KeySource,
  isConfirmed,
} from "./boards.js";
export {
  type PageField,
  type PageForm,
  type Widget,
  type WidgetKind,
  extract,
  widgetAnchor,
} from "./extract.js";
export {
  type DraftGaps,
  type FillPlan,
  type FillStep,
  type PlannedField,
  fill,
} from "./fill.js";
export { type ReconciledField, type Reconciliation, reconcile } from "./reconcile.js";
export { answersMatch } from "./values.js";
export {
  type Adapter,
  type AdapterEnv,
  DEFAULT_TIMING,
  type Timing,
  type WriteResult,
  accepts,
  adapterFor,
} from "./widgets.js";
