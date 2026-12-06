import { supabase } from '../lib/supabase';
import { Workspace, WorkspaceFile } from '../components/Dashboard/WorkspaceTypes';
import { toValidUuid } from '../utils/uuid';
import { cleanNotebookLMTitle } from '../utils/notebookTitle';
import { loadStoredWorkspaces } from '../utils/workspaceStorage';

const workspacesCacheByUser = new Map<string, { data: Workspace[]; timestamp: number }>();
const inflightFetchByUser = new Map<string, Promise<Workspace[]>>();
const workspaceFilesCacheByWsId = new Map<string, { data: WorkspaceFile[]; timestamp: number }>();
const inflightFilesFetchByWsId = new Map<string, Promise<WorkspaceFile[]>>();
const WORKSPACES_CACHE_TTL_MS = 60_000;
let lastSupabaseToastTime = 0;

function isTransientNetworkOrAuthError(err: any): boolean {
  const msg = String(err?.message || err?.error_description || err?.details || err || '').toLowerCase();
  const code = String(err?.code || err?.status || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('network request failed') ||
    msg.includes('load failed') ||
    msg.includes('fetch failed') ||
    msg.includes('aborted') ||
    msg.includes('timeout') ||
    msg.includes('jwt expired') ||
    msg.includes('invalidjwttoken') ||
    msg.includes('<!doctype') ||
    msg.includes('cookie check') ||
    msg.includes('unexpected token') ||
    msg.includes('is not valid json') ||
    code === 'pgrst301' ||
    code === 'pgrst303' ||
    code === '20'
  );
}

function reportSupabaseError(context: string, err: any, notifyToast = false): void {
  const code = err?.code || err?.status || err?.statusCode || 'SYNC_NOTICE';
  const message = err?.message || err?.error_description || String(err || 'Database sync notice');

  if (isTransientNetworkOrAuthError(err)) {
    console.debug(`[WorkspaceSync][${context}] Offline/local fallback active (${message})`);
    return;
  }

  console.warn(`[WorkspaceSync][${context}] [${code}] ${message}`);

  if (notifyToast && typeof window !== 'undefined') {
    const now = Date.now();
    if (now - lastSupabaseToastTime > 5000) {
      lastSupabaseToastTime = now;
    }
  }
}

export class WorkspaceSyncService {
  public static clearCache(userId?: string | null): void {
    if (userId) {
      workspacesCacheByUser.delete(userId);
      inflightFetchByUser.delete(userId);
    } else {
      workspacesCacheByUser.clear();
      inflightFetchByUser.clear();
      workspaceFilesCacheByWsId.clear();
      inflightFilesFetchByWsId.clear();
    }
  }

  /**
   * Helper to get current Supabase user ID if authenticated
   */
  public static async getUserId(): Promise<string | null> {
    const localUid = typeof window !== 'undefined' ? localStorage.getItem('studyweb_active_user_id') : null;
    if (!supabase) return localUid;
    try {
      const { data: { session }, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) {
        reportSupabaseError('auth.getSession', sessionErr, false);
      }
      if (session?.user?.id) return session.user.id;
      if (localUid) return localUid;
      const { data: { user } } = await supabase.auth.getUser();
      if (user?.id) return user.id;
      return localUid;
    } catch (err) {
      reportSupabaseError('getUserId', err, false);
      return localUid;
    }
  }

  private static async getAuthHeaders(explicitUserId?: string): Promise<{ userId: string | null; headers: Record<string, string> }> {
    let userId: string | null = explicitUserId || null;
    let accessToken = '';
    if (supabase) {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user?.id && !userId) userId = session.user.id;
        if (session?.access_token && session.access_token.length < 12000) {
          accessToken = session.access_token;
        }
      } catch {}
    }
    if (!userId) {
      userId = await this.getUserId();
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(userId ? { 'x-studyweb-user-id': userId } : {}),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
    };
    return { userId, headers };
  }

  /**
   * Saves or updates a workspace in the Supabase 'workspaces' table.
   * Enforces user isolation by attaching user_id.
   * Also synchronizes any files associated with this workspace to 'workspace_files'.
   */
  public static async saveWorkspace(workspace: Workspace, explicitUserId?: string): Promise<boolean> {
    const validId = toValidUuid(workspace.id);
    const { userId, headers } = await this.getAuthHeaders(explicitUserId);

    if (!userId) {
      return true;
    }

    const existingCached = workspacesCacheByUser.get(userId);
    if (existingCached) {
      const normalizedWs: Workspace = { ...workspace, id: validId };
      const exists = existingCached.data.some((w) => w.id === validId || toValidUuid(w.id) === validId);
      const updatedList = exists
        ? existingCached.data.map((w) => (w.id === validId || toValidUuid(w.id) === validId ? normalizedWs : w))
        : [normalizedWs, ...existingCached.data];
      workspacesCacheByUser.set(userId, { data: updatedList, timestamp: Date.now() });
    }
    workspaceFilesCacheByWsId.set(validId, { data: workspace.files || [], timestamp: Date.now() });

    const sanitizedFilesForJsonb = (workspace.files || []).map((f: WorkspaceFile) => {
      const copy: any = { ...f };
      // Never embed large RAG float arrays inside parent workspaces.files JSONB
      delete copy.chunks;
      // Keep compact image data URLs in JSONB up to 180KB; full 450KB image URLs are stored in workspace_files
      if (typeof copy.fileBase64 === 'string' && (copy.fileBase64.length > 180_000 || (typeof copy.url === 'string' && copy.url.startsWith('data:')))) {
        delete copy.fileBase64;
      }
      if (typeof copy.url === 'string' && copy.url.startsWith('data:') && copy.url.length > 180_000) {
        delete copy.url;
      }
      if (typeof copy.transcription === 'string' && copy.transcription.length > 24_000) {
        copy.transcription = copy.transcription.slice(0, 24_000);
      }
      if (typeof copy.contentText === 'string' && copy.contentText.length > 24_000) {
        copy.contentText = copy.contentText.slice(0, 24_000);
      }
      return copy;
    });

    const row: Record<string, any> = {
      id: validId,
      user_id: userId,
      name: workspace.name?.trim() || 'Untitled Workspace',
      subject: workspace.subject || '',
      description: workspace.description || '',
      color_theme: workspace.colorTheme || 'indigo',
      cover_image: workspace.coverImage || '',
      emoji: workspace.emoji || '🧬',
      visibility: workspace.visibility || 'private',
      template: workspace.template || 'custom',
      pinned: Boolean(workspace.pinned),
      favorite: Boolean(workspace.favorite),
      streak: workspace.streak || 0,
      study_hours: workspace.studyHours || 0,
      last_opened: new Date().toISOString(),
      is_for_sale: Boolean(workspace.isForSale),
      price: workspace.price || null,
      files: sanitizedFilesForJsonb,
      flashcards: workspace.flashcards || [],
      quizzes: workspace.quizzes || [],
      notes: workspace.notes || [],
      planner_tasks: workspace.plannerTasks || [],
      nodes: workspace.nodes || [],
      links: workspace.links || [],
      updated_at: new Date().toISOString()
    };

    let syncedViaSupabase = false;
    let lastErr: any = null;

    if (supabase) {
      try {
        const { error } = await supabase
          .from('workspaces')
          .upsert(row, { onConflict: 'id' });

        if (!error) {
          syncedViaSupabase = true;
          if (workspace.files && workspace.files.length > 0) {
            await Promise.allSettled(
              workspace.files.map((file) => this.saveWorkspaceFile(validId, file, userId))
            );
          }
          return true;
        }
        lastErr = error;
      } catch (err: any) {
        lastErr = err;
      }
    }

    // Authoritative backend sync fallback (/api/workspaces/sync) so proxy/JWT/network issues never drop workspace saves
    if (!syncedViaSupabase && typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/workspaces/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'saveWorkspace',
            userId,
            workspaceRow: row
          })
        });
        if (res.ok) {
          if (workspace.files && workspace.files.length > 0) {
            await Promise.allSettled(
              workspace.files.map((file) => this.saveWorkspaceFile(validId, file, userId))
            );
          }
          return true;
        }
      } catch (apiErr) {
        lastErr = lastErr || apiErr;
      }
    }

    if (lastErr && !isTransientNetworkOrAuthError(lastErr)) {
      reportSupabaseError('saveWorkspace', lastErr, true);
    }
    return false;
  }

  /**
   * Saves or updates an uploaded file in the Supabase 'workspace_files' table.
   */
  public static async saveWorkspaceFile(workspaceId: string, file: WorkspaceFile, explicitUserId?: string): Promise<boolean> {
    const validFileId = toValidUuid(file.id);
    const validWsId = toValidUuid(workspaceId);
    const { userId, headers } = await this.getAuthHeaders(explicitUserId);

    if (userId) {
      this.clearCache(userId);
    }

    const cleanName = cleanNotebookLMTitle(file.name, file.url, file.type);
    let candidateUrl = file.url || null;
    if (!candidateUrl && file.fileBase64 && (file.type === 'image' || file.fileMimeType?.startsWith('image/'))) {
      const cleanB64 = file.fileBase64.includes(';base64,') ? file.fileBase64.split(';base64,')[1] : file.fileBase64;
      candidateUrl = `data:${file.fileMimeType || 'image/jpeg'};base64,${cleanB64}`;
    }
    const safeUrl = (typeof candidateUrl === 'string' && candidateUrl.startsWith('data:') && candidateUrl.length > 450_000)
      ? null
      : candidateUrl;

    const fileRow: Record<string, any> = {
      id: validFileId,
      workspace_id: validWsId,
      name: cleanName || 'Study Material',
      type: file.type || 'doc',
      size: file.size || '1 KB',
      url: safeUrl,
      storage_path: file.storagePath || null,
      summary: file.summary || '',
      transcription: file.transcription || file.contentText || null,
      tags: Array.isArray(file.tags) && file.tags.length > 0 ? file.tags : ['Document'],
      highlights: Array.isArray(file.highlights) ? file.highlights : [],
      formulas: Array.isArray(file.formulas) ? file.formulas : [],
      extracted_diagrams: Array.isArray(file.extractedDiagrams) ? file.extractedDiagrams : (file.extractedDiagrams ? [JSON.stringify(file.extractedDiagrams)] : []),
      pages: typeof file.pages === 'number' ? file.pages : null,
      status: file.status || 'indexed',
      content_text: file.contentText || file.transcription || null,
      upload_date: file.uploadDate ? new Date(file.uploadDate).toISOString() : new Date().toISOString(),
      updated_at: new Date().toISOString()
    };

    if (userId) {
      fileRow.user_id = userId;
    }

    let lastErr: any = null;

    if (supabase) {
      try {
        const { data: wsRow } = await supabase
          .from('workspaces')
          .select('id')
          .eq('id', validWsId)
          .maybeSingle();

        if (!wsRow) {
          await supabase
            .from('workspaces')
            .upsert({
              id: validWsId,
              user_id: userId || null,
              name: file.name ? `Workspace: ${file.name}` : 'Workspace',
              updated_at: new Date().toISOString()
            }, { onConflict: 'id', ignoreDuplicates: true });
        }
      } catch {}

      try {
        const { error } = await supabase
          .from('workspace_files')
          .upsert(fileRow, { onConflict: 'id' });

        if (!error) {
          if (userId) {
            Promise.resolve(
              supabase
                .from('workspace_materials')
                .upsert(
                  {
                    id: validFileId,
                    user_id: userId,
                    workspace_id: validWsId,
                    file_name: cleanName || 'Study Material',
                    original_file_name: file.name || cleanName || 'Study Material',
                    file_type: file.type || 'doc',
                    file_size: file.size || '1 KB',
                    storage_path: file.storagePath || safeUrl || null,
                    extracted_text: file.contentText || file.transcription || file.summary || null,
                    updated_at: new Date().toISOString()
                  },
                  { onConflict: 'id' }
                )
            ).catch(() => {});
          }
          return true;
        }
        lastErr = error;
      } catch (err: any) {
        lastErr = err;
      }
    }

    if (typeof window !== 'undefined') {
      try {
        const res = await fetch('/api/workspaces/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'saveWorkspaceFile',
            userId,
            workspaceId: validWsId,
            fileRow
          })
        });
        if (res.ok) {
          return true;
        }
      } catch (apiErr) {
        lastErr = lastErr || apiErr;
      }
    }

    if (lastErr && !isTransientNetworkOrAuthError(lastErr)) {
      reportSupabaseError('saveWorkspaceFile', lastErr, true);
    }
    return false;
  }

  /**
   * Updates tags for a specific workspace file in Supabase.
   * Enforces user_id ownership.
   */
  public static async updateWorkspaceFileTags(workspaceId: string, fileId: string, tags: string[]): Promise<boolean> {
    if (!supabase) return false;

    try {
      const userId = await this.getUserId();
      if (!userId) return false;
      this.clearCache(userId);

      const validFileId = toValidUuid(fileId);
      const { error } = await supabase
        .from('workspace_files')
        .update({ tags, updated_at: new Date().toISOString() })
        .eq('id', validFileId)
        .eq('user_id', userId);

      if (error) {
        reportSupabaseError('updateWorkspaceFileTags', error, true);
        return false;
      }
      return true;
    } catch (err: any) {
      reportSupabaseError('updateWorkspaceFileTags', err, true);
      return false;
    }
  }

  /**
   * Renames a specific workspace file in Supabase and synchronizes the change.
   * Enforces user_id ownership and updates parent workspaces.files JSONB.
   */
  public static async renameWorkspaceFile(workspaceId: string, fileId: string, newName: string): Promise<boolean> {
    if (!supabase) return false;

    const trimmedName = String(newName || '').trim();
    if (!trimmedName) return false;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id || (await this.getUserId());
      const accessToken = session?.access_token || '';
      if (userId) this.clearCache(userId);

      const validFileId = toValidUuid(fileId);
      const validWsId = workspaceId ? toValidUuid(workspaceId) : undefined;

      // 1. Authoritative backend endpoint
      try {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          ...(userId ? { 'x-studyweb-user-id': userId } : {}),
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {})
        };
        fetch('/api/workspaces/files/rename', {
          method: 'POST',
          headers,
          body: JSON.stringify({ workspaceId: validWsId, fileId: validFileId, newName: trimmedName })
        }).catch(() => {});
      } catch {}

      // 2. Direct Supabase update on workspace_files table
      let query = supabase
        .from('workspace_files')
        .update({ name: trimmedName, updated_at: new Date().toISOString() })
        .eq('id', validFileId);

      if (userId) {
        query = query.eq('user_id', userId);
      }

      const { error } = await query;
      if (error) {
        reportSupabaseError('renameWorkspaceFile', error, true);
        return false;
      }

      // 3. Update parent workspaces.files JSONB if present
      if (validWsId) {
        try {
          const { data: wsRow } = await supabase
            .from('workspaces')
            .select('files, nodes')
            .eq('id', validWsId)
            .maybeSingle();

          if (wsRow && Array.isArray(wsRow.files)) {
            const updated = wsRow.files.map((f: any) =>
              f.id === fileId ? { ...f, name: trimmedName } : f
            );
            const updatedNodes = Array.isArray(wsRow.nodes)
              ? wsRow.nodes.map((n: any) =>
                  n?.id === `n-${fileId}`
                    ? { ...n, label: trimmedName.slice(0, 20) + (trimmedName.length > 20 ? '...' : '') }
                    : n
                )
              : undefined;

            const updatePayload: Record<string, any> = {
              files: updated,
              updated_at: new Date().toISOString()
            };
            if (updatedNodes) {
              updatePayload.nodes = updatedNodes;
            }

            await supabase
              .from('workspaces')
              .update(updatePayload)
              .eq('id', validWsId);
          }
        } catch {}
      }

      return true;
    } catch (err: any) {
      reportSupabaseError('renameWorkspaceFile', err, true);
      return false;
    }
  }

  /**
   * Deletes a file from Supabase 'workspace_files', child RAG tables, and parent 'workspaces.files' JSONB strictly owned by the current user.
   */
  public static async deleteWorkspaceFile(
    fileId: string,
    workspaceId?: string,
    fileName?: string
  ): Promise<boolean> {
    if (!supabase) return false;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id || (await this.getUserId());
      const accessToken = session?.access_token || '';
      if (!userId) return false;
      this.clearCache(userId);

      const validFileId = toValidUuid(fileId);
      const validWsId = workspaceId ? toValidUuid(workspaceId) : undefined;

      // 1. Call authoritative backend deletion route
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-studyweb-user-id': userId
      };
      if (accessToken) {
        headers['Authorization'] = `Bearer ${accessToken}`;
      }

      fetch('/api/workspaces/files/delete', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId,
          workspaceId: validWsId,
          fileId: validFileId,
          rawFileId: fileId,
          fileName: fileName || ''
        })
      }).catch(() => {});

      // 2. Delete from all Supabase file & RAG tables directly
      await Promise.allSettled([
        supabase.from('embeddings').delete().eq('document_id', validFileId),
        supabase.from('document_chunks').delete().eq('document_id', validFileId),
        supabase.from('documents').delete().eq('id', validFileId).eq('user_id', userId),
        supabase.from('study_materials').delete().eq('id', validFileId).eq('user_id', userId),
        supabase.from('workspace_files').delete().eq('id', validFileId).eq('user_id', userId)
      ]);

      // 3. Also purge the file from parent workspaces.files JSONB array in Supabase so it can never resurrect
      if (validWsId) {
        try {
          const { data: wsRow } = await supabase
            .from('workspaces')
            .select('id, files, nodes, links')
            .eq('id', validWsId)
            .eq('user_id', userId)
            .maybeSingle();

          if (wsRow) {
            const targetIds = new Set([
              String(fileId).trim().toLowerCase(),
              String(validFileId).trim().toLowerCase()
            ]);
            const targetName = (fileName || '').trim().toLowerCase();

            const updatedFiles = Array.isArray(wsRow.files)
              ? wsRow.files.filter((f: any) => {
                  const fId = String(f?.id || '').trim().toLowerCase();
                  const fUuid = f?.id ? String(toValidUuid(f.id)).trim().toLowerCase() : '';
                  const fName = String(f?.name || '').trim().toLowerCase();
                  if ((fId && targetIds.has(fId)) || (fUuid && targetIds.has(fUuid))) return false;
                  if (targetName && fName && fName === targetName) return false;
                  return true;
                })
              : [];

            const updatedNodes = Array.isArray(wsRow.nodes)
              ? wsRow.nodes.filter((n: any) => {
                  const nid = String(n?.id || '').trim().toLowerCase();
                  for (const tid of targetIds) {
                    if (nid === `n-${tid}`) return false;
                  }
                  return true;
                })
              : [];

            const updatedLinks = Array.isArray(wsRow.links)
              ? wsRow.links.filter((l: any) => {
                  const tgt = String(l?.target || '').trim().toLowerCase();
                  for (const tid of targetIds) {
                    if (tgt === `n-${tid}`) return false;
                  }
                  return true;
                })
              : [];

            await supabase
              .from('workspaces')
              .update({
                files: updatedFiles,
                nodes: updatedNodes,
                links: updatedLinks,
                updated_at: new Date().toISOString()
              })
              .eq('id', validWsId)
              .eq('user_id', userId);
          }
        } catch {}
      }

      return true;
    } catch (err) {
      reportSupabaseError('deleteWorkspaceFile', err, true);
      return false;
    }
  }

  /**
   * Deletes all files in a workspace from Supabase 'workspace_files', child RAG tables, and clears 'workspaces.files' JSONB.
   */
  public static async deleteAllWorkspaceFiles(workspaceId: string): Promise<boolean> {
    if (!supabase) return false;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id || (await this.getUserId());
      const accessToken = session?.access_token || '';
      if (!userId) return false;
      this.clearCache(userId);

      const validWsId = toValidUuid(workspaceId);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-studyweb-user-id': userId
      };
      if (accessToken) {
        headers['Authorization'] = `Bearer ${accessToken}`;
      }

      fetch('/api/workspaces/files/delete', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId,
          workspaceId: validWsId,
          clearAll: true
        })
      }).catch(() => {});

      await Promise.allSettled([
        supabase.from('embeddings').delete().eq('workspace_id', validWsId),
        supabase.from('document_chunks').delete().eq('workspace_id', validWsId),
        supabase.from('documents').delete().eq('workspace_id', validWsId).eq('user_id', userId),
        supabase.from('study_materials').delete().eq('workspace_id', validWsId).eq('user_id', userId),
        supabase.from('workspace_files').delete().eq('workspace_id', validWsId).eq('user_id', userId)
      ]);

      await supabase
        .from('workspaces')
        .update({
          files: [],
          updated_at: new Date().toISOString()
        })
        .eq('id', validWsId)
        .eq('user_id', userId);

      return true;
    } catch (err) {
      reportSupabaseError('deleteAllWorkspaceFiles', err, true);
      return false;
    }
  }

  /**
   * Deletes a workspace and all its associated files, embeddings, and notes from Supabase strictly owned by the current user.
   */
  public static async deleteWorkspace(workspaceId: string): Promise<boolean> {
    if (!supabase) return false;

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const userId = session?.user?.id || (await this.getUserId());
      const accessToken = session?.access_token || '';
      if (!userId) return false;
      this.clearCache(userId);

      const validWsId = toValidUuid(workspaceId);

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-studyweb-user-id': userId
      };
      if (accessToken) {
        headers['Authorization'] = `Bearer ${accessToken}`;
      }

      fetch('/api/workspaces/delete', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId,
          workspaceId: validWsId,
          rawWorkspaceId: workspaceId
        })
      }).catch(() => {});

      await Promise.allSettled([
        supabase.from('embeddings').delete().eq('workspace_id', validWsId),
        supabase.from('document_chunks').delete().eq('workspace_id', validWsId),
        supabase.from('processing_jobs').delete().eq('workspace_id', validWsId),
        supabase.from('generated_notes').delete().eq('workspace_id', validWsId),
        supabase.from('retrieval_logs').delete().eq('workspace_id', validWsId),
        supabase.from('documents').delete().eq('workspace_id', validWsId).eq('user_id', userId),
        supabase.from('study_materials').delete().eq('workspace_id', validWsId).eq('user_id', userId),
        supabase.from('workspace_files').delete().eq('workspace_id', validWsId).eq('user_id', userId)
      ]);

      const { error } = await supabase
        .from('workspaces')
        .delete()
        .eq('id', validWsId)
        .eq('user_id', userId);

      if (error) {
        reportSupabaseError('deleteWorkspace', error, true);
        return false;
      }
      return true;
    } catch (err) {
      reportSupabaseError('deleteWorkspace', err, true);
      return false;
    }
  }

  /**
   * Loads all workspaces strictly belonging to the authenticated user from Supabase.
   * Uses in-flight request deduplication and fast TTL caching for 1,000-user scalability.
   */
  public static async fetchWorkspaces(explicitUserId?: string, forceRefresh = false): Promise<Workspace[]> {
    const fallbackUserId = explicitUserId || (typeof window !== 'undefined' ? localStorage.getItem('studyweb_active_user_id') : null);
    if (!supabase) return loadStoredWorkspaces(fallbackUserId);

    try {
      const userId = explicitUserId || await this.getUserId();
      if (!userId) {
        return [];
      }

      if (!forceRefresh) {
        const cached = workspacesCacheByUser.get(userId);
        if (cached && Date.now() - cached.timestamp < WORKSPACES_CACHE_TTL_MS) {
          return cached.data;
        }
        const inflight = inflightFetchByUser.get(userId);
        if (inflight) {
          return inflight;
        }
      }

      const fetchPromise = (async (): Promise<Workspace[]> => {
        try {
          let rows: any[] | null = null;
          let error: any = null;
          let serverSyncedFiles: any[] = [];

          if (supabase) {
            const res = await supabase
              .from('workspaces')
              .select('*')
              .eq('user_id', userId)
              .order('created_at', { ascending: false });
            rows = res.data;
            error = res.error;
          }

          if ((error || !rows) && typeof window !== 'undefined') {
            try {
              const { headers } = await this.getAuthHeaders(userId);
              const syncRes = await fetch(`/api/workspaces/sync?userId=${encodeURIComponent(userId)}`, {
                method: 'GET',
                headers
              });
              if (syncRes.ok) {
                const syncData = await syncRes.json();
                if (Array.isArray(syncData?.workspaces)) {
                  rows = syncData.workspaces;
                  error = null;
                }
                if (Array.isArray(syncData?.files)) {
                  serverSyncedFiles = syncData.files;
                }
              }
            } catch {}
          }

          if (error) {
            if (!isTransientNetworkOrAuthError(error)) {
              reportSupabaseError('fetchWorkspaces', error, false);
            }
            const localFallback = loadStoredWorkspaces(userId);
            workspacesCacheByUser.set(userId, { data: localFallback, timestamp: Date.now() });
            return localFallback;
          }

          if (!rows || rows.length === 0) {
            workspacesCacheByUser.set(userId, { data: [], timestamp: Date.now() });
            return [];
          }

          const wsIds = rows.map((r: any) => r.id);
          const fileMap: Record<string, WorkspaceFile[]> = {};

          const addRawFileRowToMap = (f: any) => {
            if (!f || !f.workspace_id) return;
            if (!fileMap[f.workspace_id]) {
              fileMap[f.workspace_id] = [];
            }
            if (fileMap[f.workspace_id].some((ef) => ef.id === f.id)) return;
            let hydratedBase64: string | undefined = undefined;
            let hydratedMime: string | undefined = undefined;
            if (typeof f.url === 'string' && f.url.startsWith('data:')) {
              const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
              if (m) {
                hydratedMime = m[1];
                hydratedBase64 = m[2];
              }
            }
            fileMap[f.workspace_id].push({
              id: f.id,
              name: f.name || 'Untitled Document',
              type: f.type || 'doc',
              size: f.size || '1 KB',
              uploadDate: f.upload_date || f.created_at || new Date().toISOString(),
              status: (f.status as any) || 'indexed',
              url: f.url || undefined,
              fileBase64: hydratedBase64,
              fileMimeType: hydratedMime,
              storagePath: f.storage_path || undefined,
              summary: f.summary || '',
              highlights: Array.isArray(f.highlights) ? f.highlights : [],
              tags: Array.isArray(f.tags) && f.tags.length > 0 ? f.tags : ['Document'],
              transcription: f.transcription || f.content_text || undefined,
              formulas: Array.isArray(f.formulas) ? f.formulas : [],
              extractedDiagrams: f.extracted_diagrams || undefined,
              contentText: f.content_text || f.transcription || undefined,
              pages: typeof f.pages === 'number' ? f.pages : undefined
            });
          };

          serverSyncedFiles.forEach(addRawFileRowToMap);

          if (supabase) {
            try {
              const filesRes = await supabase
                .from('workspace_files')
                .select('*')
                .eq('user_id', userId)
                .in('workspace_id', wsIds);

              if (filesRes.data) {
                filesRes.data.forEach(addRawFileRowToMap);
              }
            } catch {}
          }

          const mappedWorkspaces = rows.map((row: any): Workspace => {
            const remoteTableFiles = fileMap[row.id] || [];
            const jsonbFiles = Array.isArray(row.files) ? row.files : [];
            const fileMapByKey = new Map<string, WorkspaceFile>();
            const getFileKey = (f: any) => String(f?.id || f?.name || '').trim().toLowerCase();

            jsonbFiles.forEach((f: any) => {
              if (!f) return;
              const k = getFileKey(f);
              if (k) fileMapByKey.set(k, f);
            });
            remoteTableFiles.forEach((f: any) => {
              if (!f) return;
              const byIdKey = String(f.id || '').trim().toLowerCase();
              const byNameKey = Array.from(fileMapByKey.keys()).find(existingKey => {
                const existing = fileMapByKey.get(existingKey);
                return (
                  (existing?.id && toValidUuid(existing.id) === f.id) ||
                  (existing?.name && f.name && existing.name.trim().toLowerCase() === f.name.trim().toLowerCase())
                );
              });
              const targetKey = byNameKey || byIdKey || getFileKey(f);
              if (targetKey) {
                const existing = fileMapByKey.get(targetKey);
                fileMapByKey.set(
                  targetKey,
                  existing
                    ? {
                        ...existing,
                        ...f,
                        url: f.url || existing.url,
                        fileBase64: f.fileBase64 || existing.fileBase64,
                        fileMimeType: f.fileMimeType || existing.fileMimeType,
                        summary: f.summary || existing.summary,
                        transcription: f.transcription || existing.transcription,
                        contentText: f.contentText || existing.contentText
                      }
                    : f
                );
              }
            });
            const files = Array.from(fileMapByKey.values());

            const jsonbNotes = Array.isArray(row.notes) ? row.notes : [];
            const noteMapById = new Map<string, any>();
            jsonbNotes.forEach((n: any) => { if (n && n.id) noteMapById.set(n.id, n); });
            const notes = Array.from(noteMapById.values());

            const jsonbFlashcards = Array.isArray(row.flashcards) ? row.flashcards : [];
            const fcMapById = new Map<string, any>();
            jsonbFlashcards.forEach((fc: any) => { if (fc && fc.id) fcMapById.set(fc.id, fc); });
            const flashcards = Array.from(fcMapById.values());

            workspaceFilesCacheByWsId.set(toValidUuid(row.id), { data: files, timestamp: Date.now() });
            return {
              id: row.id,
              name: row.name || 'Untitled Workspace',
              subject: row.subject || 'General',
              description: row.description || '',
              colorTheme: (row.color_theme as any) || 'indigo',
              coverImage: row.cover_image || 'https://images.unsplash.com/photo-1517842645767-c639042777db?q=80&w=600&auto=format&fit=crop',
              emoji: row.emoji || '🧬',
              visibility: (row.visibility as any) || 'private',
              template: (row.template as any) || 'custom',
              pinned: Boolean(row.pinned),
              favorite: Boolean(row.favorite),
              streak: row.streak || 1,
              studyHours: row.study_hours || 0,
              lastOpened: row.last_opened ? new Date(row.last_opened).toLocaleDateString() : 'Just Now',
              isForSale: Boolean(row.is_for_sale),
              price: row.price ? Number(row.price) : undefined,
              files,
              flashcards,
              quizzes: Array.isArray(row.quizzes) ? row.quizzes : [],
              notes,
              plannerTasks: Array.isArray(row.planner_tasks) ? row.planner_tasks : [],
              nodes: Array.isArray(row.nodes) && row.nodes.length > 0 ? row.nodes : [
                { id: 'n-root', label: row.name, type: 'topic', color: '#6366F1', x: 250, y: 150 },
                ...files.map((file: any, idx: number) => ({
                  id: `n-${file.id}`,
                  label: file.name.slice(0, 20) + '...',
                  type: 'file' as const,
                  color: '#3B82F6',
                  x: 100 + (idx % 5) * 80,
                  y: 200 + Math.floor(idx / 5) * 80,
                  details: `${file.type?.toUpperCase() || 'DOC'} file`
                }))
              ],
              links: Array.isArray(row.links) && row.links.length > 0 ? row.links : files.map((file: any) => ({
                source: 'n-root',
                target: `n-${file.id}`
              }))
            };
          });

          workspacesCacheByUser.set(userId, { data: mappedWorkspaces, timestamp: Date.now() });
          return mappedWorkspaces;
        } finally {
          inflightFetchByUser.delete(userId);
        }
      })();

      inflightFetchByUser.set(userId, fetchPromise);
      return await fetchPromise;
    } catch (err: any) {
      reportSupabaseError('fetchWorkspaces', err, false);
      return loadStoredWorkspaces(fallbackUserId);
    }
  }

  /**
   * Claims and migrates any local workspaces (from guest session) to the newly authenticated user.
   */
  public static async claimWorkspacesForUser(localWorkspaces: Workspace[], userId: string): Promise<Workspace[]> {
    if (!supabase || !userId || !localWorkspaces || localWorkspaces.length === 0) return localWorkspaces || [];

    try {
      await Promise.allSettled(
        localWorkspaces.map((ws) => this.saveWorkspace(ws, userId))
      );
      return await this.fetchWorkspaces(userId, true);
    } catch (err: any) {
      reportSupabaseError('claimWorkspacesForUser', err, false);
      return localWorkspaces;
    }
  }

  /**
   * Fetches all files for a specific workspace directly from Supabase workspace_files table,
   * strictly scoped to the authenticated user.
   */
  public static async fetchWorkspaceFiles(workspaceId: string, forceRefresh = false): Promise<WorkspaceFile[]> {
    if (!workspaceId || workspaceId === 'general-study') return [];
    const localUid = typeof window !== 'undefined' ? localStorage.getItem('studyweb_active_user_id') : null;
    const getLocalFilesFallback = (uid: string | null): WorkspaceFile[] => {
      if (!uid || !workspaceId) return [];
      const localWs = loadStoredWorkspaces(uid);
      const validTarget = toValidUuid(workspaceId);
      const matched = localWs.find((w) => w.id === workspaceId || toValidUuid(w.id) === validTarget);
      return Array.isArray(matched?.files) ? matched.files : [];
    };

    if (!supabase) return getLocalFilesFallback(localUid);
    try {
      const userId = await this.getUserId();
      if (!userId) return [];

      const validWsId = toValidUuid(workspaceId);
      if (!forceRefresh) {
        const cached = workspaceFilesCacheByWsId.get(validWsId);
        if (cached && Date.now() - cached.timestamp < WORKSPACES_CACHE_TTL_MS) {
          return cached.data;
        }
        const inflight = inflightFilesFetchByWsId.get(validWsId);
        if (inflight) {
          return inflight;
        }
      }

      const fetchFilesPromise = (async (): Promise<WorkspaceFile[]> => {
        try {
          const { data: rows, error } = await supabase
            .from('workspace_files')
            .select('*')
            .eq('workspace_id', validWsId)
            .eq('user_id', userId)
            .order('created_at', { ascending: false });

          if (error) {
            reportSupabaseError('fetchWorkspaceFiles', error, false);
            return getLocalFilesFallback(userId);
          }
          if (!rows) return getLocalFilesFallback(userId);

          const mappedFiles = rows.map((f: any): WorkspaceFile => {
            let hydratedBase64: string | undefined = undefined;
            let hydratedMime: string | undefined = undefined;
            if (typeof f.url === 'string' && f.url.startsWith('data:')) {
              const m = f.url.match(/^data:([^;]+);base64,(.+)$/);
              if (m) {
                hydratedMime = m[1];
                hydratedBase64 = m[2];
              }
            }
            return {
              id: f.id,
              name: f.name || 'Untitled Document',
              type: f.type || 'doc',
              size: f.size || '1 KB',
              uploadDate: f.upload_date || f.created_at || new Date().toISOString(),
              status: (f.status as any) || 'indexed',
              url: f.url || undefined,
              fileBase64: hydratedBase64,
              fileMimeType: hydratedMime,
              storagePath: f.storage_path || undefined,
              summary: f.summary || '',
              highlights: Array.isArray(f.highlights) ? f.highlights : [],
              tags: Array.isArray(f.tags) && f.tags.length > 0 ? f.tags : ['Document'],
              transcription: f.transcription || f.content_text || undefined,
              formulas: Array.isArray(f.formulas) ? f.formulas : [],
              extractedDiagrams: f.extracted_diagrams || undefined,
              contentText: f.content_text || f.transcription || undefined,
              pages: typeof f.pages === 'number' ? f.pages : undefined
            };
          });

          workspaceFilesCacheByWsId.set(validWsId, { data: mappedFiles, timestamp: Date.now() });
          return mappedFiles;
        } finally {
          inflightFilesFetchByWsId.delete(validWsId);
        }
      })();

      inflightFilesFetchByWsId.set(validWsId, fetchFilesPromise);
      return await fetchFilesPromise;
    } catch (err) {
      reportSupabaseError('fetchWorkspaceFiles', err, false);
      return getLocalFilesFallback(localUid);
    }
  }

  /**
   * Saves a workspace note into the parent workspace's `notes` JSONB array in Supabase.
   */
  public static async saveWorkspaceNote(workspaceId: string, note: any, explicitUserId?: string): Promise<boolean> {
    if (!note) return false;
    try {
      const validWsId = toValidUuid(workspaceId);
      const { userId, headers } = await this.getAuthHeaders(explicitUserId);
      if (!userId) return false;
      this.clearCache(userId);

      if (supabase) {
        try {
          const { data: wsRow } = await supabase
            .from('workspaces')
            .select('notes')
            .eq('id', validWsId)
            .eq('user_id', userId)
            .maybeSingle();

          const existingNotes = Array.isArray(wsRow?.notes) ? wsRow.notes : [];
          const filtered = existingNotes.filter((n: any) => n?.id !== note.id);
          const updatedNotes = [note, ...filtered];

          const { error } = await supabase
            .from('workspaces')
            .update({ notes: updatedNotes, updated_at: new Date().toISOString() })
            .eq('id', validWsId)
            .eq('user_id', userId);

          if (!error) {
            return true;
          }
        } catch {}
      }

      if (typeof window !== 'undefined') {
        const res = await fetch('/api/workspaces/sync', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            action: 'saveWorkspaceNote',
            userId,
            workspaceId: validWsId,
            note
          })
        });
        if (res.ok) return true;
      }
      return false;
    } catch (err) {
      if (!isTransientNetworkOrAuthError(err)) {
        reportSupabaseError('saveWorkspaceNote', err, true);
      }
      return false;
    }
  }
}
