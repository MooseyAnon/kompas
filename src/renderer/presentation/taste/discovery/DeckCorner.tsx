import React from 'react';
import folder from '../assets/folder-blue.png';
import { SearchLauncher } from '../search/SearchWindow';

/**
 * Bottom left of the deck: the search window icon, and below it the CV
 * folder with its name written on the front.
 */
export function DeckCorner({
  filedCount,
  filing = false,
  folderRef,
  onOpenSearch,
}: {
  filedCount: number;
  filing?: boolean;
  folderRef?: React.Ref<HTMLImageElement>;
  onOpenSearch: () => void;
}) {
  return (
    <div className="taste-deck-corner">
      <SearchLauncher onOpen={onOpenSearch} />
      <div className="taste-folder" data-filing={filing}>
        <img ref={folderRef} src={folder} alt="" aria-hidden="true" />
        <span>
          {filedCount > 0
            ? `${filedCount} CV${filedCount === 1 ? '' : 's'}`
            : 'Your CVs'}
        </span>
      </div>
    </div>
  );
}
