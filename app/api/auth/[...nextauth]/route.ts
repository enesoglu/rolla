/**
 * Auth.js'in giriş/çıkış/callback uçları. Tüm mantık auth.ts'te; burası
 * sadece handler'ları Next'in route sistemine bağlar.
 */
import { handlers } from "../../../../auth";

export const { GET, POST } = handlers;
