import { glob } from 'astro/loaders'
import { z } from 'astro/zod'
import { defineCollection } from 'astro:content'

const blog = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/blog' }),
  schema: z.object({
    title: z.string(),
    date: z.string(),
    // Rendered as the page's meta + og:description, so a shared link previews
    // with something. Optional: a post without one just has no description,
    // exactly as before.
    description: z.string().optional(),
    // The blog index's thumbnail, when the post's first picture is not the one
    // to show.
    image: z.string().optional(),
    // A post written before the tracks it links to are published. It is not
    // built, so `checkBuiltLinks` never sees its dead links and main can be
    // deployed as it stands. Take the flag off when the tracks are there.
    draft: z.boolean().optional(),
  }),
})

export const collections = { blog }
