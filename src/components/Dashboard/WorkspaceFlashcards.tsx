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
  onAddFlashcard,
  onToggleBookmark,
  onBoxChange,
  onUpdateWorkspace
}: WorkspaceFlashcardsProps) {
  return (
    <div className="w-full">
      <FlashcardStudySession
        activeWorkspace={workspace}
        workspaces={[workspace]}
        onUpdateWorkspace={onUpdateWorkspace}
      />
    </div>
  );
}
