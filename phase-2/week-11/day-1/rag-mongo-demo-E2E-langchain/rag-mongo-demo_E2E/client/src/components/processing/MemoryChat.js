import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Box, Paper, Typography, TextField, Button, IconButton, Chip, Divider,
  CircularProgress, List, ListItem, ListItemButton, ListItemText, Checkbox, Tooltip, Stack,
} from '@mui/material';
import SendIcon from '@mui/icons-material/Send';
import AddCommentIcon from '@mui/icons-material/AddComment';
import RefreshIcon from '@mui/icons-material/Refresh';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome';
import MemoryIcon from '@mui/icons-material/Memory';
import { runRagPipeline } from '../../lib/ragPipeline';

const API = 'http://localhost:3001';
const LS_KEY = 'memorychat_conversation_id';

// Turn stored content (object, clean JSON, or messy LLM text) into an object when possible.
function coerceToObject(content) {
  if (content && typeof content === 'object') return content;
  if (typeof content !== 'string') return null;
  let s = content.trim();
  try { return JSON.parse(s); } catch { /* fall through to cleanup */ }
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();            // drop reasoning blocks
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);             // unwrap code fences
  if (fence) s = fence[1].trim();
  const first = s.indexOf('{'); const last = s.lastIndexOf('}');      // take the outer {...}
  if (first !== -1 && last > first) s = s.slice(first, last + 1);
  try { return JSON.parse(s); } catch { return null; }
}

// Pull the generated test cases out of a response (object or JSON string).
function extractTestCases(content) {
  const obj = coerceToObject(content);
  if (obj && Array.isArray(obj.newTestCases)) return { cases: obj.newTestCases, obj };
  return { cases: [], raw: typeof content === 'string' ? content : JSON.stringify(content, null, 2) };
}

function TestCaseCards({ content }) {
  const { cases, raw } = extractTestCases(content);
  if (!cases.length) {
    return <Box component="pre" sx={{ m: 0, whiteSpace: 'pre-wrap', fontSize: 13, fontFamily: 'monospace' }}>{raw}</Box>;
  }
  return (
    <Stack spacing={1.5}>
      {cases.map((tc, i) => (
        <Paper key={i} variant="outlined" sx={{ p: 1.5, borderRadius: 2 }}>
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5, flexWrap: 'wrap' }}>
            <Chip size="small" label={tc.testCaseId || `TC_${i + 1}`} color="primary" />
            {tc.priority && <Chip size="small" variant="outlined" label={tc.priority} />}
            {tc.testType && <Chip size="small" variant="outlined" label={tc.testType} />}
            {tc.riskLevel && <Chip size="small" variant="outlined" label={`Risk: ${tc.riskLevel}`} />}
          </Stack>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>{tc.testCaseTitle || tc.title}</Typography>
          {tc.testCaseDescription && <Typography variant="body2" sx={{ color: 'text.secondary', mb: 0.5 }}>{tc.testCaseDescription}</Typography>}
          {tc.preconditions && <Typography variant="caption" display="block"><b>Preconditions:</b> {tc.preconditions}</Typography>}
          {tc.testSteps && (
            <Box component="pre" sx={{ m: 0, mt: 0.5, whiteSpace: 'pre-wrap', fontSize: 12.5, fontFamily: 'monospace', bgcolor: 'action.hover', p: 1, borderRadius: 1 }}>
              {String(tc.testSteps).replace(/\\r\\n/g, '\n')}
            </Box>
          )}
          {tc.expectedResults && <Typography variant="caption" display="block" sx={{ mt: 0.5 }}><b>Expected:</b> {tc.expectedResults}</Typography>}
          {Array.isArray(tc.sourceCitations) && tc.sourceCitations.length > 0 && (
            <Typography variant="caption" display="block" sx={{ mt: 0.5, color: 'text.secondary' }}>
              <b>Grounded in:</b> {tc.sourceCitations.join(', ')}
            </Typography>
          )}
        </Paper>
      ))}
    </Stack>
  );
}

export default function MemoryChat() {
  const [conversationId, setConversationId] = useState(() => {
    try { return localStorage.getItem(LS_KEY) || null; } catch { return null; }
  });
  const [messages, setMessages] = useState([]);        // { role, content }
  const [input, setInput] = useState('');
  const [useRag, setUseRag] = useState(true);
  const [loading, setLoading] = useState(false);
  const [stepText, setStepText] = useState('');
  const [error, setError] = useState('');
  const [history, setHistory] = useState([]);
  const [selected, setSelected] = useState(() => new Set());
  const threadEndRef = useRef(null);

  const persistConversationId = (id) => {
    setConversationId(id);
    try { if (id) localStorage.setItem(LS_KEY, id); else localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
  };

  const loadHistory = useCallback(async () => {
    try {
      const res = await fetch(`${API}/api/memory/history?limit=25`);
      if (res.ok) setHistory((await res.json()).items || []);
    } catch { /* ignore */ }
  }, []);

  const loadConversation = useCallback(async (id) => {
    try {
      const res = await fetch(`${API}/api/memory/conversation/${id}`);
      if (res.ok) {
        const data = await res.json();
        setMessages(data.messages || []);
        persistConversationId(id);
      }
    } catch { /* ignore */ }
  }, []);

  useEffect(() => { loadHistory(); }, [loadHistory]);
  useEffect(() => { if (conversationId && messages.length === 0) loadConversation(conversationId); /* eslint-disable-next-line */ }, []);
  useEffect(() => { threadEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, stepText]);

  const newConversation = () => {
    persistConversationId(null);
    setMessages([]);
    setError('');
  };

  const toggleSelect = (id) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const allSelected = history.length > 0 && selected.size === history.length;
  const toggleSelectAll = () => setSelected(allSelected ? new Set() : new Set(history.map((h) => h.memoryRecordId)));

  const clearSelected = async () => {
    if (selected.size === 0) return;
    const ids = [...selected];
    const deletedConvIds = new Set(history.filter((h) => ids.includes(h.memoryRecordId)).map((h) => h.conversationId));
    try {
      const res = await fetch(`${API}/api/memory/history/delete`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memoryRecordIds: ids }),
      });
      if (!res.ok) throw new Error('delete failed');
      setSelected(new Set());
      await loadHistory();
      // If the open conversation's records were all removed, reset the thread.
      if (conversationId && deletedConvIds.has(conversationId)) newConversation();
    } catch {
      setError('Could not clear the selected chats.');
    }
  };

  const send = async () => {
    const query = input.trim();
    if (!query || loading) return;
    setError('');
    setInput('');
    setMessages((m) => [...m, { role: 'user', content: query }]);
    setLoading(true);

    try {
      let augmentedPrompt = null;
      let ragMeta = null;
      if (useRag) {
        const r = await runRagPipeline(query, { count: 6, onStep: setStepText });
        augmentedPrompt = r.fullPrompt;
        ragMeta = r.ragMeta;
      }
      setStepText('Generating test cases + saving to memory...');

      const res = await fetch(`${API}/api/memory/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query,
          augmentedPrompt,
          ragMeta,
          conversationId,
          temperature: 0.5,
          maxTokens: 8000,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.details || data.error || `Request failed (${res.status})`);

      persistConversationId(data.conversationId);
      setMessages((m) => [...m, {
        role: 'assistant',
        content: data.response,
        meta: { provider: data.provider, model: data.model, ragUsed: data.ragUsed, tokens: data.tokens, executionId: data.executionId, memoryRecordId: data.memoryRecordId },
      }]);
      loadHistory();
    } catch (e) {
      setError(e.message || 'Generation failed');
    } finally {
      setLoading(false);
      setStepText('');
    }
  };

  const onKeyDown = (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(); };

  return (
    <Box sx={{ display: 'flex', gap: 2, height: 'calc(100vh - 160px)', minHeight: 500 }}>
      {/* History panel */}
      <Paper variant="outlined" sx={{ width: 300, display: { xs: 'none', md: 'flex' }, flexDirection: 'column', borderRadius: 2 }}>
        <Box sx={{ p: 1.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>History</Typography>
          <IconButton size="small" onClick={loadHistory}><RefreshIcon fontSize="small" /></IconButton>
        </Box>
        {history.length > 0 && (
          <Box sx={{ px: 1, pb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Checkbox size="small" checked={allSelected} indeterminate={selected.size > 0 && !allSelected} onChange={toggleSelectAll} />
            <Typography variant="caption" sx={{ flex: 1, color: 'text.secondary' }}>
              {selected.size > 0 ? `${selected.size} selected` : 'Select all'}
            </Typography>
            <Tooltip title="Clear selected (also removes from the database)">
              <span>
                <Button size="small" color="error" startIcon={<DeleteOutlineIcon />} disabled={selected.size === 0} onClick={clearSelected}>
                  Clear
                </Button>
              </span>
            </Tooltip>
          </Box>
        )}
        <Divider />
        <List dense sx={{ overflowY: 'auto', flex: 1 }}>
          {history.length === 0 && <Typography variant="caption" sx={{ p: 2, color: 'text.secondary' }}>No past generations yet.</Typography>}
          {history.map((h) => (
            <ListItem key={h.memoryRecordId} disablePadding sx={{ pl: 0.5 }}>
              <ListItemButton
                selected={h.conversationId === conversationId}
                onClick={() => loadConversation(h.conversationId)}
                sx={{ borderRadius: 1, alignItems: 'center', gap: 0.5 }}
              >
                <Checkbox
                  size="small"
                  edge="start"
                  checked={selected.has(h.memoryRecordId)}
                  onChange={() => toggleSelect(h.memoryRecordId)}
                  onClick={(e) => e.stopPropagation()}
                  sx={{ p: 0.5, flexShrink: 0, alignSelf: 'center' }}
                />
                <ListItemText
                  primary={h.query}
                  primaryTypographyProps={{ noWrap: true, fontSize: 13 }}
                  secondary={new Date(h.createdAt).toLocaleString()}
                  secondaryTypographyProps={{ fontSize: 11 }}
                  sx={{ my: 0 }}
                />
              </ListItemButton>
            </ListItem>
          ))}
        </List>
      </Paper>

      {/* Chat column */}
      <Paper variant="outlined" sx={{ flex: 1, display: 'flex', flexDirection: 'column', borderRadius: 2, overflow: 'hidden' }}>
        <Box sx={{ p: 1.5, display: 'flex', alignItems: 'center', gap: 1, borderBottom: 1, borderColor: 'divider' }}>
          <MemoryIcon color="primary" />
          <Typography variant="subtitle1" sx={{ fontWeight: 700, flex: 1 }}>Memory Chat</Typography>
          {conversationId && <Tooltip title={conversationId}><Chip size="small" label={`conv ${conversationId.slice(0, 8)}`} /></Tooltip>}
          <Tooltip title={useRag
            ? 'RAG grounding ON — generation uses test cases retrieved from your database'
            : 'RAG grounding OFF — plain LLM + memory (no retrieval)'}>
            <Chip
              size="small"
              icon={<AutoAwesomeIcon />}
              label={useRag ? 'RAG' : 'RAG off'}
              color={useRag ? 'primary' : 'default'}
              variant={useRag ? 'filled' : 'outlined'}
              onClick={() => setUseRag((v) => !v)}
              sx={{ cursor: 'pointer', fontWeight: 600 }}
            />
          </Tooltip>
          <Button size="small" startIcon={<AddCommentIcon />} onClick={newConversation}>New</Button>
        </Box>

        {/* Thread */}
        <Box sx={{ flex: 1, overflowY: 'auto', p: 2, bgcolor: 'background.default' }}>
          {messages.length === 0 && !loading && (
            <Typography variant="body2" sx={{ color: 'text.secondary', textAlign: 'center', mt: 4 }}>
              Ask for test cases. The chat remembers earlier turns, so you can say things like<br />"add a negative case for the same feature."
            </Typography>
          )}
          <Stack spacing={2}>
            {messages.map((m, i) => (
              <Box key={i} sx={{ display: 'flex', justifyContent: m.role === 'user' ? 'flex-end' : 'flex-start' }}>
                <Paper
                  elevation={0}
                  sx={{
                    p: 1.5, maxWidth: m.role === 'user' ? '75%' : '92%', borderRadius: 2,
                    bgcolor: m.role === 'user' ? 'primary.main' : 'background.paper',
                    color: m.role === 'user' ? 'primary.contrastText' : 'text.primary',
                    border: m.role === 'user' ? 'none' : 1, borderColor: 'divider',
                  }}
                >
                  {m.role === 'user'
                    ? <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap' }}>{m.content}</Typography>
                    : <>
                        <TestCaseCards content={m.content} />
                        {m.meta && (
                          <Stack direction="row" spacing={1} sx={{ mt: 1, flexWrap: 'wrap' }}>
                            {m.meta.ragUsed && <Chip size="small" color="success" variant="outlined" label="RAG-grounded" />}
                            <Chip size="small" variant="outlined" label={`${m.meta.provider} / ${m.meta.model}`} />
                            {m.meta.tokens?.totalTokens != null && <Chip size="small" variant="outlined" label={`${m.meta.tokens.totalTokens} tok`} />}
                          </Stack>
                        )}
                      </>}
                </Paper>
              </Box>
            ))}
            {loading && (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}>
                <CircularProgress size={16} />
                <Typography variant="caption">{stepText || 'Working...'}</Typography>
              </Box>
            )}
          </Stack>
          <div ref={threadEndRef} />
        </Box>

        {error && <Typography variant="caption" color="error" sx={{ px: 2, py: 0.5 }}>{error}</Typography>}

        {/* Composer */}
        <Box sx={{ p: 1.5, borderTop: 1, borderColor: 'divider', display: 'flex', gap: 1 }}>
          <TextField
            fullWidth multiline maxRows={6} size="small"
            placeholder="Describe the user story / ask for test cases…  (Ctrl+Enter to send)"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={loading}
          />
          <Button variant="contained" endIcon={<SendIcon />} onClick={send} disabled={loading || !input.trim()}>Send</Button>
        </Box>
      </Paper>
    </Box>
  );
}
