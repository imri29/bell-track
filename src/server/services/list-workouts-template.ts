import { prisma } from "@/server/db";

type ListWorkoutTemplatesFilters = {
  tagSlugs?: string[];
};

export async function listWorkoutTemplates(userId: string, filters?: ListWorkoutTemplatesFilters) {
  const tagSlugs = filters?.tagSlugs;

  return prisma.workoutTemplate.findMany({
    where: {
      userId,
      ...(tagSlugs && tagSlugs.length > 0
        ? {
            tags: {
              some: {
                tag: {
                  slug: { in: tagSlugs },
                },
              },
            },
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    include: {
      exercises: {
        include: {
          exercise: true,
        },
        orderBy: [{ group: "asc" }, { order: "asc" }],
      },
      tags: {
        include: { tag: true },
      },
    },
  });
}
