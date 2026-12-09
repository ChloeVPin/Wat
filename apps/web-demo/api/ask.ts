import { handleAsk } from "../server/ask";

export const config = { runtime: "edge" };

export default function handler(req: Request) {
  return handleAsk(req, process.env as Record<string, string | undefined>);
}
