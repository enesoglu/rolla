/**
 * Auth.js sign-in/sign-out/callback endpoints. All logic lives in auth.ts; this
 * file only wires the handlers into Next's route system.
 */
import { handlers } from "../../../../auth";

export const { GET, POST } = handlers;
