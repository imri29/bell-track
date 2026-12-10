import { createHash } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { workoutExerciseInputSchema } from "@/server/api/schemas";
import { prisma } from "@/server/db";

const exerciseSchema = workoutExerciseInputSchema
  .omit({ exerciseId: true, order: true })
  .extend({
    name: z.string().trim().min(1).max(200),
    sets: z.number().int().positive(),
    reps: z
      .string()
      .trim()
      .max(500)
      .optional()
      .describe("Reps or seconds, such as 8 or [40,40]. Omit if unknown."),
    weight: z.number().min(0).optional().describe("Weight in kg. Omit if unknown."),
    restTime: z.number().int().min(0).optional(),
  })
  .strict();

const workoutSchema = z.strictObject({
  requestId: z.string().uuid().describe("Generate once per workout and reuse for retries."),
  date: z.iso.datetime({ offset: true }).describe("Workout date and time with timezone."),
  duration: z.number().int().positive().optional().describe("Total workout minutes, if known."),
  notes: z.string().max(5000).optional(),
  exercises: z.array(exerciseSchema).min(1).max(100),
});

function failure(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

export function registerLogWorkout(server: McpServer, userId: string) {
  server.registerTool(
    "log_workout",
    {
      description:
        "Save a completed workout to Bell Track history when the user asks to log it. Use exact Bell Track exercise names and omit unreported weights or reps.",
      inputSchema: workoutSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ requestId, date, duration, notes, exercises }) => {
      const id =
        "mcp_" +
        createHash("sha256")
          .update(JSON.stringify([userId, requestId]))
          .digest("hex");
      const where = { id, userId };
      const saved = (alreadyLogged: boolean) => {
        const output = { workoutId: id, alreadyLogged };
        return {
          structuredContent: output,
          content: [{ type: "text" as const, text: JSON.stringify(output) }],
        };
      };

      try {
        if (await prisma.workout.findFirst({ where, select: { id: true } })) return saved(true);

        const catalog = await prisma.exercise.findMany({
          where: { name: { in: exercises.map(({ name }) => name) } },
          select: { id: true, name: true },
        });
        const exerciseIds = new Map(catalog.map(({ id, name }) => [name, id]));
        const rows = [];
        for (const [order, { name, reps, ...prescription }] of exercises.entries()) {
          const exerciseId = exerciseIds.get(name);
          if (!exerciseId) return failure(`Exercise not found in Bell Track: ${name}`);
          rows.push({ ...prescription, exerciseId, order, reps: reps ?? "" });
        }

        await prisma.workout.create({
          data: { id, userId, date: new Date(date), duration, notes, exercises: { create: rows } },
          select: { id: true },
        });
        return saved(false);
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002" &&
          (await prisma.workout.findFirst({ where, select: { id: true } }))
        )
          return saved(true);
        return failure("Bell Track could not save this workout. Retry with the same requestId.");
      }
    },
  );
}
