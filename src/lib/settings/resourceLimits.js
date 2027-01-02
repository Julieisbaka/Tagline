export function resourceLimits(settings) {
  return {
    searchMaxResults: settings.lowResourceMode
      ? Math.min(settings.searchMaxResults, 20)
      : settings.searchMaxResults,
  };
}
