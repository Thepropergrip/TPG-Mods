import { handlePortal } from "../../../server/portal.mjs";

export async function onRequest(context) {
  return handlePortal(context.request, context.env);
}
