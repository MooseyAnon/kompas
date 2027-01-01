import React from 'react';
import folder from '../../assets/folder-blue.png';
import { SearchLauncher } from '../../search/SearchWindow';

/**
 * Bottom left of the deck: the search window icon, and below it the
 * folder of CVs tailored to roles, once there are any.
 */
export function DeckCorner({
  filedCount = 0,
  filing = false,
  folderRef,
  onOpenSearch,
  showFolder = false,
  writing = false,
  onOpenFolder,
}: {
  filedCount?: number;
  filing?: boolean;
  folderRef?: React.Ref<HTMLImageElement>;
  onOpenSearch: () => void;
  /** The folder shows once it holds a CV, or one is on its way in. */
  showFolder?: boolean;
  /** A CV is being written in the background. */
  writing?: boolean;
  onOpenFolder?: () => void;
}) {
  return (
    <div className="taste-deck-corner">
      <SearchLauncher onOpen={onOpenSearch} />
      {(showFolder || filedCount > 0) && (
        <button
          type="button"
          className="taste-folder"
          data-filing={filing}
          data-writing={writing || undefined}
          aria-label={`Tailored CVs${writing ? ', one being written' : ''}`}
          onClick={onOpenFolder}
        >
          <img ref={folderRef} src={folder} alt="" aria-hidden="true" />
          {writing && (
            <i className="taste-folder-writing" aria-hidden="true">
              ✍️
            </i>
          )}
          <span>
            {filedCount > 0
              ? `${filedCount} tailored CV${filedCount === 1 ? '' : 's'}`
              : 'Tailored CVs'}
          </span>
        </button>
      )}
    </div>
  );
}
