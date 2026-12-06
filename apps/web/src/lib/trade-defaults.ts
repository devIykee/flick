import { LEVERAGE_CHIPS, SIZE_CHIPS_USD } from "@flick/sdk";

/** Out-of-the-box size before the user picks one in the size sheet. */
export const DEFAULT_SIZE_USD: (typeof SIZE_CHIPS_USD)[number] = 10;

/** Out-of-the-box leverage before the user picks one in the size sheet. */
export const DEFAULT_LEVERAGE: (typeof LEVERAGE_CHIPS)[number] = 5;
