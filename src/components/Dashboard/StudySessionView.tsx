import React from 'react';
import FlashcardStudySession from './FlashcardStudySession';
import { Workspace } from './WorkspaceTypes';

interface StudySessionViewProps {
  workspaces?: Workspace[];
  activeWorkspace?: Workspace | null;
  onSelectWorkspace?: (ws: Workspace) => void;
  onUpdateWorkspace?: (updatedFields: Partial<Workspace>) => void;
}

export default function StudySessionView({
  workspaces = [],
  activeWorkspace = null,
  onSelectWorkspace,
  onUpdateWorkspace
}: StudySessionViewProps) {
  return (
    <div className="w-full min-h-full">
      <FlashcardStudySession
        workspaces={workspaces}
        activeWorkspace={activeWorkspace}
        onSelectWorkspace={onSelectWorkspace}
        onUpdateWorkspace={onUpdateWorkspace}
      />
    </div>
  );
}
