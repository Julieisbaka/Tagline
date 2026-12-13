export function surfaceKey(surface) {
  return `extension:${surface.host.manifest.id}:${surface.kind}:${surface.id}`;
}

export function panelsForPlacement(surfaces, placement, activePath, mode) {
  return (surfaces || []).filter(
    (surface) =>
      surface.kind === 'panels' &&
      surface.placement === placement &&
      surface.visible &&
      (!surface.when?.extensions?.length ||
        surface.when.extensions.includes(activePath?.match(/\.[^.]+$/)?.[0]?.toLowerCase())) &&
      (!surface.when?.mode || surface.when.mode === mode)
  );
}
