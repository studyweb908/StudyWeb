import React from 'react';
import { Workspace, FlashcardItem } from './WorkspaceTypes';
import FlashcardStudySession from './FlashcardStudySession';

interface WorkspaceFlashcardsProps {
  workspace: Workspace;
  onAddFlashcard: (card: FlashcardItem) => void;
  onToggleBookmark: (cardId: string) => void;
  onBoxChange: (cardId: string, box: 1 | 2 | 3) => void;
  onUpdateWorkspace?: (updatedFields: Partial<Workspace>) => void;
}

export default function WorkspaceFlashcards({
  workspace,
  onUpdateWorkspace
}: WorkspaceFlashcardsProps) {
  return (
    <div className="w-full p-2 sm:p-4">
      <FlashcardStudySession
        activeWorkspace={workspace}
        workspaces={[workspace]}
        scopedToWorkspace={true}
        onUpdateWorkspace={(fullUpdatedWs) => {
          if (onUpdateWorkspace) {
            onUpdateWorkspace({ flashcards: fullUpdatedWs.flashcards });
          }
        }}
      />
    </div>
  );
}
