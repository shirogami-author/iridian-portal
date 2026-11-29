import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
import { portalFields } from './lib/model.mjs';

// Pages are staged into src/content/docs/ from the private content repo at
// build time (scripts/stage-content.mjs). The schema is Starlight's, extended
// with the portal fields (SPEC §5.1). The build-time guard
// (src/integrations/content-guard.mjs) has already applied the strict,
// per-category rules before Astro reads anything.
//
// Session pages are ordered by session number in the sidebar: the transform
// gives them a sidebar order, so the content format needs no Starlight
// fields.
const schema = (context) =>
	docsSchema({ extend: z.object(portalFields(z)) })(context).transform((data) =>
		data.category === 'session' && data.session !== undefined
			? { ...data, sidebar: { ...data.sidebar, order: data.session } }
			: data,
	);

export const collections = {
	docs: defineCollection({ loader: docsLoader(), schema }),
};
