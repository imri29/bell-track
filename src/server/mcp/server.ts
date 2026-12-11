import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { parseComplexSubExercises } from "@/lib/complex-sub-exercises";
import { listWorkoutTemplates } from "@/server/services/list-workouts-template";
import { registerListWorkoutHistory } from "./list-workout-history";
import { registerLogWorkout } from "./log-workout";

export function createMcpServer(userId: string, canLogWorkouts = false) {
  const server = new McpServer({ name: "bell-track", version: "1.0.0" });

  server.registerTool(
    "list_templates",
    {
      description:
        "List saved workout templates with exercise prescriptions and complex movements.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const templates = await listWorkoutTemplates(userId);
      const output = {
        templates: templates.map(({ id, name, description, exercises }) => ({
          id,
          name,
          description,
          exercises: exercises.map(({ exercise, sets, reps, unit, weight, notes, restTime }) => ({
            name: exercise.name,
            type: exercise.type,
            sets,
            reps,
            unit,
            weightKg: weight,
            notes,
            restTimeSeconds: restTime,
            movements: parseComplexSubExercises(exercise.subExercises),
          })),
        })),
      };

      return {
        structuredContent: output,
        content: [{ type: "text", text: JSON.stringify(output) }],
      };
    },
  );
  registerListWorkoutHistory(server, userId);
  if (canLogWorkouts) registerLogWorkout(server, userId);
  return server;
}
