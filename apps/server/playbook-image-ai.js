// SPDX-License-Identifier: AGPL-3.0-only
// The account form's new background pictures, made by the shared AI workers (capability image.generate).
import sharp from "sharp";

const CAPABILITY = "image.generate";

export function createPlaybookImageAi({ workers }) {
  return {
    available: async () => {
      await workers().init();
      return workers().candidates({ capability: CAPABILITY }).some((worker) => workers().stateOf(worker).online);
    },
    submit: async ({ profileId, projectId, prompt }) =>
      (await workers().submit({ capability: CAPABILITY, params: { prompt }, profileId, project: projectId, priority: "high" })).id,
    // { status, backdrop }: backdrop is the picture as a data URL once the job is done.
    result: async ({ profileId, projectId, id }) => {
      const job = await workers().getJob(id, profileId);
      if (job.project !== projectId || job.capability !== CAPABILITY) throw Object.assign(new Error("Job not found."), { statusCode: 404 });
      if (job.status === "failed" || job.status === "canceled") return { status: "failed" };
      if (job.status !== "done" || !job.outputs.length) return { status: job.status };
      const bytes = await workers().output(id, job.outputs[0].name, profileId);
      const jpeg = await sharp(bytes).resize(2560, 2560, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
      return { status: "done", backdrop: `data:image/jpeg;base64,${jpeg.toString("base64")}` };
    },
  };
}
