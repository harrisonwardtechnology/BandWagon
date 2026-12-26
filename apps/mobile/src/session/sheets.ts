// Whether the app has one of iOS's own sheets open (passkey, Face ID, share).
// Those can make the app "inactive", and the privacy cover must not draw over them.
let open = 0;

export const systemSheetOpen = () => open > 0;

export async function withSystemSheet<T>(show: () => Promise<T>): Promise<T> {
  open += 1;
  try {
    return await show();
  } finally {
    open -= 1;
  }
}
