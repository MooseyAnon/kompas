import {
  CLASSIC_CV_TEMPLATE_ID,
  type CvSnapshot,
} from '../../../../shared/contracts/cv';
import { AppError } from '../../../ipc/errors';
import { renderClassicCv } from './classic';

export interface CvTemplateMetadata {
  id: CvSnapshot['templateId'];
  displayName: string;
  description?: string;
}

interface CvTemplate {
  metadata: CvTemplateMetadata;
  render: (snapshot: CvSnapshot) => string;
}

const templates: readonly CvTemplate[] = [
  {
    metadata: {
      id: CLASSIC_CV_TEMPLATE_ID,
      displayName: 'Classic',
      description: 'A4, single column with conventional CV sections.',
    },
    render: renderClassicCv,
  },
];

export function listCvTemplates(): CvTemplateMetadata[] {
  return templates.map(({ metadata }): CvTemplateMetadata => ({ ...metadata }));
}

/** Trusted, self-contained HTML. Display it in a sandboxed iframe without scripts. */
export function renderCvPreview(snapshot: CvSnapshot): string {
  const template = templates.find(
    ({ metadata }): boolean => metadata.id === snapshot.templateId,
  );
  if (!template) throw new AppError('INVALID_INPUT', 'Unknown CV template.');

  return template.render(snapshot);
}
