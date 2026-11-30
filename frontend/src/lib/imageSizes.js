/** Property and room photos: cards and the gallery show them 4:3; the large cover may trim the edges a little */
export const PROPERTY_PHOTO_HINT = 'Upload 1600 × 1200 px (4:3, landscape). Keep the main subject in the middle, as some screens trim the edges.';
export const ROOM_PHOTO_HINT = 'Room photos: upload 1600 × 1200 px (4:3, landscape).';

/** What to upload for a destination, matching where the photo is shown. Spread onto <SingleImage>. */
export const DESTINATION_PHOTO = {
  // popular destination cards on the app and website home
  city: { label: 'City photo (home & search cards)', hint: 'Upload 800 × 1000 px (4:5, portrait). Keep the main subject in the middle.', aspect: 'aspect-[4/5]' },
  // link preview of the state guide page
  state: { label: 'State photo (shared link preview)', hint: 'Upload 1200 × 630 px (about 1.9:1, landscape).', aspect: 'aspect-[40/21]' },
};
