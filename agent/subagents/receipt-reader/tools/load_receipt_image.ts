import { defineTool, toolOutput, toolOutputPart } from "eve/tools";
import { z } from "zod";
import { getStore } from "../../../lib/store";

export default defineTool({
  description: "Load the receipt image with this id so you can see it.",
  inputSchema: z.object({ imageId: z.string().regex(/^[A-Za-z0-9_-]+$/) }),
  label: false,
  async execute({ imageId }) {
    const image = getStore().getImage(imageId);
    if (!image) throw new Error(`No image ${imageId}.`);
    return { imageId, mediaType: image.mediaType, base64: Buffer.from(image.bytes).toString("base64") };
  },
  toModelOutput(output) {
    return toolOutput.content([
      toolOutputPart.text(`Receipt image ${output.imageId}:`),
      toolOutputPart.file(output.base64, { mediaType: output.mediaType }),
    ]);
  },
});
