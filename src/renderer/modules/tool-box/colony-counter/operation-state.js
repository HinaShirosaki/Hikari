// Image revisions invalidate pending work without pretending an inference has
// stopped. Keep its busy flag until it settles so the model cannot run twice.
export function invalidateColonyImage(state) {
  state.imageRevision = (state.imageRevision || 0) + 1;
  state.isImageLoading = false;
  return state.imageRevision;
}

export function isColonyBusy(state) {
  return Boolean(state.isImageLoading || state.isCropLoading || state.isModelRunning);
}
