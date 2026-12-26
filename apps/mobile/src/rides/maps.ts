// Links that hand an address to a maps app. Open one only when the person taps for
// it, and never log it or put it in a report.
const query = encodeURIComponent;

export const appleMapsUrl = (address: string) => `https://maps.apple.com/?q=${query(address)}`;

export const googleMapsUrl = (address: string) => `comgooglemaps://?q=${query(address)}`;

/** Enough to ask iOS whether Google Maps is there, with no address in it. */
export const GOOGLE_MAPS_APP = "comgooglemaps://";
