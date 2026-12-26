// Whether to offer adding a passkey. A code sign-in asks for it, and it's shown
// once, after the screens have changed to the signed-in ones. Memory only.
let wanted = false;

export const offerPasskey = () => {
  wanted = true;
};
export const endOffer = () => {
  wanted = false;
};
export const passkeyOffered = () => wanted;
