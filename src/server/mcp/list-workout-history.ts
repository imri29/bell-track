import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { parseComplexSubExercises } from "@/lib/complex-sub-exercises";
import { prisma } from "@/server/db";

export function registerListWorkoutHistory(server: McpServer, userId: string) {
  server.registerTool(
    "list_workout_history",
    {
      description:
        "List completed workouts, newest first. Read what was actually logged, including weights, sets, reps or seconds, and notes describing swaps. Search by workout notes or exercise name.",
      annotations: { readOnlyHint: true },
      inputSchema: z.strictObject({
        search: z.string().trim().min(1).max(200).optional(),
        limit: z.number().int().min(1).max(25).optional(),
        offset: z.number().int().min(0).max(10000).optional(),
      }),
    },
    async ({ search, limit = 5, offset = 0 }) => {
      const match = search ? { contains: search, mode: "insensitive" as const } : undefined;
      const workouts = await prisma.workout.findMany({
        where: {
          userId,
          ...(match && {
            OR: [
              { notes: match },
              { exercises: { some: { OR: [{ notes: match }, { exercise: { name: match } }] } } },
            ],
          }),
        },
        orderBy: [{ date: "desc" }, { id: "desc" }],
        skip: offset,
        take: limit + 1,
        select: {
          id: true,
          date: true,
          duration: true,
          notes: true,
          exercises: {
            orderBy: [{ group: "asc" }, { order: "asc" }, { id: "asc" }],
            select: {
              sets: true,
              reps: true,
              unit: true,
              weight: true,
              restTime: true,
              notes: true,
              group: true,
              sectionTitle: true,
              exercise: { select: { name: true, type: true, subExercises: true } },
            },
          },
        },
      });
      const output = {
        workouts: workouts.slice(0, limit).map(({ date, duration, exercises, ...workout }) => ({
          ...workout,
          date: date.toISOString(),
          durationMinutes: duration,
          exercises: exercises.map(({ exercise, weight, restTime, reps, ...entry }) => ({
            ...entry,
            name: exercise.name,
            type: exercise.type,
            reps: reps.trim() || null,
            weightKg: weight,
            restTimeSeconds: restTime,
            movements: parseComplexSubExercises(exercise.subExercises),
          })),
        })),
        nextOffset: workouts.length > limit && offset + limit <= 10000 ? offset + limit : null,
      };
      return {
        structuredContent: output,
        content: [{ type: "text", text: JSON.stringify(output) }],
      };
    },
  );
}
