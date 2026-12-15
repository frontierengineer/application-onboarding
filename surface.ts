import type { SurfaceRegistration } from '../application';
import { mountChecklist } from './src/view/checklist.ts';
import { mountGuide } from './src/view/guide.ts';

export const registration = {
  panels: {
    guide: { mount: (context) => mountGuide(context) },
    checklist: { mount: (context) => mountChecklist(context) },
  },
} satisfies SurfaceRegistration;
