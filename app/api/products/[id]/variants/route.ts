import { NextRequest } from "next/server";
import { POST as addVariantPost } from "../route";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: { id: string } }
) {
  return addVariantPost(request, context);
}
