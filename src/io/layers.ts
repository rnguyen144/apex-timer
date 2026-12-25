export type Layer = 'satellite' | 'street';
const esri = (name: string) => (z: number, x: number, y: number) => `https://server.arcgisonline.com/ArcGIS/rest/services/${name}/MapServer/tile/${z}/${y}/${x}`;
export const LAYERS: Record<Layer, { url: (z: number, x: number, y: number) => string; credit: string }> = {
  satellite: { url: esri('World_Imagery'), credit: 'Esri, Maxar, Earthstar Geographics' },
  street: { url: esri('World_Street_Map'), credit: 'Esri, HERE, Garmin, OpenStreetMap contributors' },
};
export const MAX_ZOOM = 19;
