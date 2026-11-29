import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';

// Pages are staged into src/content/docs/ from the private content repo at
// build time (scripts/stage-content.mjs). The portal-specific frontmatter
// schema extends docsSchema in M2.
export const collections = {
	docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }),
};
