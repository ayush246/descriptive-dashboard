/// <reference lib="webworker" />
import { readFile } from './import';

/** Reads files away from the page, which would otherwise stand still while a large one is parsed. */
addEventListener('message', ({ data }: MessageEvent<{ file: File; language: string }>) => {
  readFile(data.file, data.language).then(
    (dataset) => postMessage({ dataset }),
    (error: unknown) =>
      postMessage({
        error: error instanceof Error ? error.message : 'That file could not be read.',
      }),
  );
});
