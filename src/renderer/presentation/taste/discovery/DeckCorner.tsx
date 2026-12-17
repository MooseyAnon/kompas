import React from 'react';
import folder from '../assets/folder-blue.png';
import { SearchLauncher } from '../search/SearchWindow';

/**
 * Bottom left of the deck: the search window icon, and below it the
 * folder of CVs tailored to roles, once there are any.
 */
export function DeckCorner({
  filedCount,
  filing = false,
  folderRef,
  onOpenSearch,
  showFolder = false,
}: {
  filedCount: number;
  filing?: boolean;
  folderRef?: React.Ref<HTMLImageElement>;
  onOpenSearch: () => void;
  /** The folder shows once it holds a CV, or one is on its way in. */
  showFolder?: boolean;
}) {
  return (
    <div className="taste-deck-corner">
      <SearchLauncher onOpen={onOpenSearch} />
      {(showFolder || filedCount > 0) && (
        <div className="taste-folder" data-filing={filing}>
          <img ref={folderRef} src={folder} alt="" aria-hidden="true" />
          <span>
            {filedCount > 0
              ? `${filedCount} tailored CV${filedCount === 1 ? '' : 's'}`
              : 'Tailored CVs'}
          </span>
        </div>
      )}
    </div>
  );
}
