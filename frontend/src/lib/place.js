/** "Rajasthan", or "Dubai, United Arab Emirates" — the country is named only outside India */
export const stateLabel = (state) => (state?.country && state.country !== 'India' ? `${state.name}, ${state.country}` : state?.name || '');
