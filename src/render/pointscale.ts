// Picture pixels to a page pixel, for the shaders that size their points in pixels: without it the spray and the mist came out
// half as big on a phone drawn at twice the sharpness. core/main.ts sets it with the size of the canvas.
export const pointScale = { value: 1 };
