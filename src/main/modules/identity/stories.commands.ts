import {
  deletedOutputSchema,
  storiesListInputSchema,
  storiesListOutputSchema,
  storyCreateInputSchema,
  storyIdInputSchema,
  storyItemOutputSchema,
  storyRetryOutputSchema,
  storySourceSchema,
  storyUpdateInputSchema,
  type ExperienceStory,
  type StoriesList,
} from '../../../shared/contracts';
import { defineCommand, type ModuleManifest } from '../../ipc/dispatcher';
import type { StoriesService } from './stories.service';

export function storyCommands(
  stories: StoriesService,
): ModuleManifest['commands'] {
  const repository = stories.repository;

  return {
    'stories.list': defineCommand({
      input: storiesListInputSchema,
      output: storiesListOutputSchema,
      handle: ({ sourceDocumentId }): StoriesList =>
        stories.list(sourceDocumentId),
    }),
    'stories.create': defineCommand({
      input: storyCreateInputSchema,
      output: storyItemOutputSchema,
      handle: ({ experienceId, fields }): { item: ExperienceStory } => ({
        item: repository.create(experienceId, fields),
      }),
    }),
    'stories.update': defineCommand({
      input: storyUpdateInputSchema,
      output: storyItemOutputSchema,
      handle: ({ id, fields }): { item: ExperienceStory } => ({
        item: repository.update(id, fields),
      }),
    }),
    'stories.confirm': defineCommand({
      input: storyIdInputSchema,
      output: storyItemOutputSchema,
      handle: ({ id }): { item: ExperienceStory } => ({
        item: repository.confirm(id),
      }),
    }),
    'stories.delete': defineCommand({
      input: storyIdInputSchema,
      output: deletedOutputSchema,
      handle: ({ id }): { deleted: true } => {
        repository.delete(id);
        return { deleted: true };
      },
    }),
    'stories.retry': defineCommand({
      input: storySourceSchema,
      output: storyRetryOutputSchema,
      handle: (source): { started: boolean } => ({
        started: stories.retry(source),
      }),
    }),
  };
}
