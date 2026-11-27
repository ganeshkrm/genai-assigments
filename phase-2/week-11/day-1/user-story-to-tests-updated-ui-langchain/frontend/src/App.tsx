import { useEffect, useRef, useState } from 'react'
import { connectJira, generateTests, getJiraProjects, getJiraStories } from './api'
import { GenerateRequest, GenerateResponse, JiraConnection, JiraProject, JiraStory, TestCase } from './types'

const initialFormData: GenerateRequest = {
  storyTitle: '',
  summary: '',
  acceptanceCriteria: '',
  description: '',
  additionalInfo: ''
}

function parseStorySections(description: string): Pick<GenerateRequest, 'summary' | 'acceptanceCriteria' | 'description'> {
  const fields: Pick<GenerateRequest, 'summary' | 'acceptanceCriteria' | 'description'> = {
    summary: '',
    acceptanceCriteria: '',
    description: ''
  }
  const labels = new Map<string, keyof typeof fields>([
    ['summary', 'summary'],
    ['acceptance criteria', 'acceptanceCriteria'],
    ['description', 'description']
  ])
  let activeField: keyof typeof fields | null = null
  let hasRecognizedSection = false

  description.split(/\r?\n/).forEach(line => {
    const heading = line.match(/^\s{0,3}(?:#{1,6}\s*)?(?:\*\*)?(Summary|Acceptance Criteria|Description)(?:\*\*)?(?:\s*:\s*(.*))?\s*$/i)
    if (heading) {
      activeField = labels.get(heading[1].toLowerCase()) || null
      hasRecognizedSection = hasRecognizedSection || activeField !== null
      if (activeField && heading[2]) {
        fields[activeField] = heading[2].trim()
      }
    } else if (activeField) {
      fields[activeField] = [fields[activeField], line].filter(Boolean).join('\n').trim()
    }
  })

  if (!hasRecognizedSection) {
    fields.description = description.trim()
  }

  return fields
}

function App() {
  const [formData, setFormData] = useState<GenerateRequest>(initialFormData)
  const [results, setResults] = useState<GenerateResponse | null>(null)
  const [isLoading, setIsLoading] = useState<boolean>(false)
  const [error, setError] = useState<string | null>(null)
  const [resetMessage, setResetMessage] = useState<string | null>(null)
  const [expandedTestCases, setExpandedTestCases] = useState<Set<string>>(new Set())
  const [jiraConnection, setJiraConnection] = useState<JiraConnection['user'] | null>(null)
  const [jiraProjects, setJiraProjects] = useState<JiraProject[]>([])
  const [selectedJiraProject, setSelectedJiraProject] = useState<string>('')
  const [jiraStories, setJiraStories] = useState<JiraStory[]>([])
  const [selectedJiraStory, setSelectedJiraStory] = useState<string | null>(null)
  const [jiraNextPageToken, setJiraNextPageToken] = useState<string | undefined>()
  const [jiraIsLastPage, setJiraIsLastPage] = useState<boolean>(true)
  const [isJiraLoading, setIsJiraLoading] = useState<boolean>(false)
  const [jiraError, setJiraError] = useState<string | null>(null)
  const resetMessageTimeout = useRef<ReturnType<typeof setTimeout> | null>(null)
  const jiraRequestId = useRef(0)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light'
    try {
      return (localStorage.getItem('theme') as 'light' | 'dark') || 'light'
    } catch {
      return 'light'
    }
  })

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      localStorage.setItem('theme', theme)
    } catch {
      /* ignore persistence errors (private mode, etc.) */
    }
  }, [theme])

  useEffect(() => {
    return () => {
      if (resetMessageTimeout.current) {
        clearTimeout(resetMessageTimeout.current)
      }
    }
  }, [])

  const toggleTestCaseExpansion = (testCaseId: string) => {
    const newExpanded = new Set(expandedTestCases)
    if (newExpanded.has(testCaseId)) {
      newExpanded.delete(testCaseId)
    } else {
      newExpanded.add(testCaseId)
    }
    setExpandedTestCases(newExpanded)
  }

  const handleInputChange = (field: keyof GenerateRequest, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }

  const handleReset = () => {
    jiraRequestId.current += 1
    setFormData(initialFormData)
    setResults(null)
    setError(null)
    setJiraError(null)
    setExpandedTestCases(new Set())
    setJiraConnection(null)
    setJiraProjects([])
    setSelectedJiraProject('')
    setJiraStories([])
    setSelectedJiraStory(null)
    setJiraNextPageToken(undefined)
    setJiraIsLastPage(true)
    setIsJiraLoading(false)
    setResetMessage('Reset done')

    if (resetMessageTimeout.current) {
      clearTimeout(resetMessageTimeout.current)
    }

    resetMessageTimeout.current = setTimeout(() => {
      setResetMessage(null)
      resetMessageTimeout.current = null
    }, 5000)
  }

  const handleConnectJira = async () => {
    const requestId = ++jiraRequestId.current
    setIsJiraLoading(true)
    setJiraError(null)

    try {
      const connection = await connectJira()
      if (requestId !== jiraRequestId.current) return

      const projects = await getJiraProjects()
      if (requestId !== jiraRequestId.current) return

      setJiraConnection(connection.user)
      setJiraProjects(projects)
      setJiraStories([])
      setJiraNextPageToken(undefined)
      setJiraIsLastPage(true)
      // Keep the "Select a project" default instead of auto-selecting the
      // first project. The user picks a project, which loads its stories.
      setSelectedJiraProject('')
      setSelectedJiraStory(null)
    } catch (err) {
      if (requestId === jiraRequestId.current) {
        setJiraError(err instanceof Error ? err.message : 'Unable to connect to Jira')
      }
    } finally {
      if (requestId === jiraRequestId.current) {
        setIsJiraLoading(false)
      }
    }
  }

  const handleJiraProjectChange = async (projectKey: string) => {
    const requestId = ++jiraRequestId.current
    setSelectedJiraProject(projectKey)
    setSelectedJiraStory(null)
    setJiraStories([])
    setJiraNextPageToken(undefined)
    setJiraIsLastPage(true)
    setJiraError(null)

    if (!projectKey) {
      setIsJiraLoading(false)
      return
    }

    setIsJiraLoading(true)
    try {
      const page = await getJiraStories(projectKey)
      if (requestId !== jiraRequestId.current) return

      setJiraStories(page.issues)
      setJiraNextPageToken(page.nextPageToken)
      setJiraIsLastPage(page.isLast)
    } catch (err) {
      if (requestId === jiraRequestId.current) {
        setJiraError(err instanceof Error ? err.message : 'Unable to load Jira stories')
      }
    } finally {
      if (requestId === jiraRequestId.current) {
        setIsJiraLoading(false)
      }
    }
  }

  const handleLoadMoreJiraStories = async () => {
    if (!selectedJiraProject || !jiraNextPageToken) {
      return
    }

    const requestId = ++jiraRequestId.current
    setIsJiraLoading(true)
    setJiraError(null)
    try {
      const page = await getJiraStories(selectedJiraProject, jiraNextPageToken)
      if (requestId !== jiraRequestId.current) return

      setJiraStories(previous => [...previous, ...page.issues])
      setJiraNextPageToken(page.nextPageToken)
      setJiraIsLastPage(page.isLast)
    } catch (err) {
      if (requestId === jiraRequestId.current) {
        setJiraError(err instanceof Error ? err.message : 'Unable to load more Jira stories')
      }
    } finally {
      if (requestId === jiraRequestId.current) {
        setIsJiraLoading(false)
      }
    }
  }

  const handleSelectJiraStory = (story: JiraStory) => {
    const sections = parseStorySections(story.description)
    setFormData({
      ...initialFormData,
      storyTitle: story.summary,
      summary: sections.summary || story.summary,
      acceptanceCriteria: story.acceptanceCriteria || sections.acceptanceCriteria,
      description: sections.description
    })
    setSelectedJiraStory(story.key)
    setResults(null)
    setError(null)
    setExpandedTestCases(new Set())
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (!formData.storyTitle.trim() || !formData.summary.trim() || !formData.acceptanceCriteria.trim()) {
      setError('Story Title, Summary, and Acceptance Criteria are required')
      return
    }

    setIsLoading(true)
    setError(null)

    try {
      const response = await generateTests(formData)
      setResults(response)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate tests')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div>
      <style>{`
        * {
          box-sizing: border-box;
          margin: 0;
          padding: 0;
        }

        :root {
          --bg: #f4f7f3;
          --surface: #ffffff;
          --border: #e3e8e0;
          --text: #1f2a24;
          --muted: #6b7a72;
          --brand: #00c853;
          --brand-dark: #009624;
          --brand-darker: #00791d;
          --brand-soft: #e6f7ec;
          --input-bg: #fbfdfa;
          --input-bg-focus: #ffffff;
          --surface-alt: #f6f9f2;
          --surface-raised: #ffffff;
          --row-hover: #f7faf3;
          --divider: #eef1ec;
        }

        :root[data-theme="dark"] {
          --bg: #3c3c3c;
          --surface: #464646;
          --border: #585858;
          --text: #ededed;
          --muted: #b3b3b3;
          --brand: #00e676;
          --brand-dark: #00c853;
          --brand-darker: #74e3a0;
          --brand-soft: #3e4f44;
          --input-bg: #343434;
          --input-bg-focus: #4a4a4a;
          --surface-alt: #414141;
          --surface-raised: #505050;
          --row-hover: #4a4a4a;
          --divider: #4d4d4d;
          color-scheme: dark;
        }

        .theme-toggle-wrap {
          position: fixed;
          top: 14px;
          right: 14px;
          z-index: 50;
          display: inline-flex;
          align-items: center;
          gap: 7px;
        }

        .theme-toggle-label {
          font-size: 10.5px;
          font-weight: 700;
          letter-spacing: 0.01em;
          color: var(--muted);
          user-select: none;
          white-space: nowrap;
        }
        .theme-toggle-label .state-on { color: var(--brand-darker); }

        .theme-toggle {
          width: 31px;
          height: 31px;
          border-radius: 50%;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          font-size: 13.5px;
          line-height: 1;
          cursor: pointer;
          background: var(--surface-alt);
          color: var(--text);
          border: 1px solid var(--border);
          transition: transform 0.15s ease, border-color 0.2s, background 0.2s, box-shadow 0.2s;
        }
        .theme-toggle:hover {
          border-color: var(--brand);
          transform: translateY(-2px);
          box-shadow: 0 10px 24px rgba(0,200,83,0.28);
        }
        .theme-toggle:active { transform: translateY(0); }
        .theme-toggle:focus-visible {
          outline: none;
          box-shadow: 0 0 0 4px rgba(0,200,83,0.25);
        }

        body {
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Roboto', sans-serif;
          color: var(--text);
          line-height: 1.6;
          min-height: 100vh;
          background:
            radial-gradient(900px 500px at 8% -8%, rgba(0,200,83,0.14), transparent 55%),
            radial-gradient(700px 400px at 100% 0%, rgba(0,200,83,0.08), transparent 50%),
            var(--bg);
          background-attachment: fixed;
        }

        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }

        @keyframes floatGlow {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-6px); }
        }

        @keyframes spin { to { transform: rotate(360deg); } }

        .container {
          max-width: 95%;
          width: 100%;
          margin: 0 auto;
          padding: 24px;
          min-height: 100vh;
        }

        @media (min-width: 768px) { .container { max-width: 92%; padding: 36px; } }
        @media (min-width: 1024px) { .container { max-width: 90%; padding: 44px; } }
        @media (min-width: 1600px) { .container { max-width: 1600px; padding: 52px; } }

        .header {
          text-align: center;
          margin-bottom: 40px;
          animation: fadeUp 0.6s ease both;
        }

        .badge-pill {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 6px 14px;
          border-radius: 999px;
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.35);
          color: var(--brand-darker);
          font-size: 13px;
          font-weight: 600;
          margin-bottom: 18px;
        }

        .badge-dot {
          width: 8px; height: 8px; border-radius: 50%;
          background: var(--brand);
          box-shadow: 0 0 12px var(--brand);
          animation: floatGlow 2.4s ease-in-out infinite;
        }

        .title {
          font-size: clamp(2.1rem, 5vw, 3.2rem);
          font-weight: 800;
          letter-spacing: -0.02em;
          color: var(--text);
          margin-bottom: 12px;
        }
        .title .accent { color: var(--brand-dark); }

        .subtitle {
          color: var(--muted);
          font-size: 1.05rem;
          max-width: 560px;
          margin: 0 auto;
        }

        /* Side-by-side workspace — always two columns on desktop */
        .workspace {
          display: grid;
          grid-template-columns: 1fr;
          gap: 26px;
          align-items: start;
        }
        @media (min-width: 1024px) {
          .workspace {
            grid-template-columns: minmax(440px, 520px) 1fr;
          }
        }
        @media (min-width: 1600px) {
          .workspace {
            grid-template-columns: minmax(520px, 600px) 1fr;
          }
        }

        .form-container {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 24px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.6s ease 0.08s both;
        }
        @media (min-width: 1024px) {
          .form-container {
            position: sticky;
            top: 24px;
          }
        }

        .workspace-toolbar {
          grid-column: 1 / -1;
          display: flex;
          flex-wrap: wrap;
          justify-content: flex-end;
          align-items: center;
          gap: 12px;
          margin-bottom: 14px;
        }

        .jira-connected-label {
          color: var(--brand-darker);
          font-size: 13px;
          font-weight: 600;
        }

        .jira-connect-btn {
          background: var(--brand-soft);
          color: var(--brand-darker);
          border: 1px solid rgba(0,200,83,0.35);
          padding: 8px 14px;
          border-radius: 9px;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          transition: background 0.2s, border-color 0.2s;
        }

        .jira-connect-btn:hover:not(:disabled) {
          background: #d5f2df;
          border-color: var(--brand);
        }

        .jira-connect-btn:disabled,
        .jira-load-more:disabled {
          cursor: not-allowed;
          opacity: 0.55;
        }

        .reset-message {
          color: var(--brand-darker);
          font-size: 13px;
          font-weight: 600;
        }

        .reset-btn {
          background: transparent;
          color: var(--muted);
          border: 1px solid var(--border);
          padding: 8px 14px;
          border-radius: 9px;
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
          transition: color 0.2s, border-color 0.2s, background 0.2s;
        }

        .reset-btn:hover:not(:disabled) {
          color: var(--brand-darker);
          border-color: var(--brand);
          background: var(--brand-soft);
        }

        .reset-btn:disabled {
          cursor: not-allowed;
          opacity: 0.5;
        }

        .form-group { margin-bottom: 16px; }
        .form-group:last-of-type { margin-bottom: 0; }

        .form-label {
          display: block;
          font-weight: 600;
          margin-bottom: 8px;
          color: var(--text);
          font-size: 14px;
        }
        .form-label .req { color: var(--brand-dark); margin-left: 3px; }

        .form-input, .form-textarea {
          width: 100%;
          padding: 12px 14px;
          border: 1px solid var(--border);
          border-radius: 11px;
          font-size: 14px;
          color: var(--text);
          background: var(--input-bg);
          transition: border-color 0.2s, box-shadow 0.2s, background 0.2s;
          font-family: inherit;
        }

        .form-input::placeholder, .form-textarea::placeholder { color: #9aa89f; }

        .form-input:focus, .form-textarea:focus {
          outline: none;
          border-color: var(--brand);
          background: var(--input-bg-focus);
          box-shadow: 0 0 0 4px rgba(0,200,83,0.18);
        }

        .form-textarea { resize: none; min-height: 96px; }
        .form-textarea.tall { min-height: 120px; }

        .submit-btn {
          margin-top: 20px;
          width: 100%;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          color: #fff;
          border: none;
          padding: 13px 28px;
          border-radius: 12px;
          font-size: 15px;
          font-weight: 700;
          letter-spacing: 0.02em;
          cursor: pointer;
          transition: transform 0.15s ease, box-shadow 0.25s ease, filter 0.2s;
          box-shadow: 0 8px 22px rgba(0,200,83,0.35);
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 10px;
        }

        .submit-btn:hover:not(:disabled) {
          transform: translateY(-2px);
          box-shadow: 0 14px 30px rgba(0,200,83,0.45);
          filter: brightness(1.03);
        }
        .submit-btn:active:not(:disabled) { transform: translateY(0); }

        .submit-btn:disabled {
          cursor: not-allowed;
          background: #c6d4bb;
          box-shadow: none;
        }

        .btn-spinner {
          width: 16px; height: 16px;
          border: 2px solid rgba(255,255,255,0.5);
          border-top-color: #fff;
          border-radius: 50%;
          animation: spin 0.7s linear infinite;
        }

        .output-col { min-width: 0; }

        .jira-picker {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 20px;
          margin-bottom: 20px;
          box-shadow: 0 8px 22px rgba(31,42,36,0.05);
          animation: fadeUp 0.35s ease both;
        }

        .jira-picker-header {
          display: flex;
          justify-content: space-between;
          align-items: baseline;
          flex-wrap: wrap;
          gap: 8px 16px;
          margin-bottom: 16px;
        }

        .jira-picker-title {
          color: var(--text);
          font-size: 17px;
          font-weight: 700;
        }

        .jira-picker-status {
          color: var(--muted);
          font-size: 12px;
        }

        .jira-project-label {
          display: block;
          color: var(--text);
          font-size: 13px;
          font-weight: 600;
          margin-bottom: 7px;
        }

        .jira-project-select {
          width: 100%;
          min-height: 42px;
          padding: 9px 12px;
          background: var(--input-bg);
          color: var(--text);
          border: 1px solid var(--border);
          border-radius: 8px;
          font: inherit;
        }

        .jira-story-list {
          margin-top: 18px;
          border-top: 1px solid var(--border);
        }

        .jira-story-list-title {
          color: var(--muted);
          font-size: 12px;
          font-weight: 700;
          padding: 12px 0 4px;
          text-transform: uppercase;
        }

        .jira-story-item {
          width: 100%;
          display: grid;
          grid-template-columns: minmax(72px, auto) minmax(0, 1fr);
          gap: 12px;
          align-items: start;
          text-align: left;
          padding: 12px 8px;
          border: 0;
          border-bottom: 1px solid var(--divider);
          background: transparent;
          color: var(--text);
          cursor: pointer;
          font: inherit;
        }

        .jira-story-item:hover,
        .jira-story-item.selected {
          background: var(--row-hover);
        }

        .jira-story-key {
          color: var(--brand-darker);
          font-size: 12px;
          font-weight: 700;
        }

        .jira-story-copy { min-width: 0; }
        .jira-story-summary { font-size: 13px; font-weight: 600; overflow-wrap: anywhere; }
        .jira-story-description {
          color: var(--muted);
          display: -webkit-box;
          font-size: 12px;
          line-height: 1.45;
          margin-top: 4px;
          overflow: hidden;
          overflow-wrap: anywhere;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
        }

        .jira-story-empty {
          color: var(--muted);
          font-size: 13px;
          padding: 14px 0 4px;
        }

        .jira-load-more {
          margin-top: 12px;
          padding: 8px 12px;
          border: 1px solid var(--border);
          border-radius: 8px;
          background: var(--surface-raised);
          color: var(--brand-darker);
          font-size: 13px;
          font-weight: 600;
          cursor: pointer;
        }

        .error-banner {
          background: #fdeceb;
          border: 1px solid #f5c2be;
          color: #b3261e;
          padding: 14px 18px;
          border-radius: 12px;
          margin-bottom: 20px;
          display: flex;
          align-items: center;
          gap: 10px;
          animation: fadeUp 0.3s ease both;
        }

        .placeholder-card {
          background:
            radial-gradient(400px 200px at 50% 0%, rgba(0,200,83,0.08), transparent 70%),
            var(--surface);
          border: 1px dashed rgba(0,200,83,0.45);
          border-radius: 18px;
          padding: 72px 34px;
          text-align: center;
          color: var(--muted);
          min-height: 420px;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          animation: fadeUp 0.5s ease both;
        }
        .placeholder-icon {
          width: 76px;
          height: 76px;
          border-radius: 20px;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 36px;
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.35);
          margin-bottom: 20px;
          animation: floatGlow 3s ease-in-out infinite;
        }
        .placeholder-title {
          font-size: 1.25rem;
          font-weight: 700;
          color: var(--text);
          margin-bottom: 8px;
        }
        .placeholder-text { max-width: 360px; font-size: 14.5px; }
        .placeholder-hints {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          justify-content: center;
          margin-top: 22px;
        }
        .placeholder-hints .meta-chip { background: var(--surface-alt); }

        .loading {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          text-align: center;
          padding: 56px 30px;
          color: var(--muted);
          font-size: 16px;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
        }
        .loading .big-spinner {
          width: 42px; height: 42px;
          border: 3px solid rgba(0,200,83,0.2);
          border-top-color: var(--brand-dark);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }

        .results-container {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 18px;
          padding: 30px;
          box-shadow: 0 10px 30px rgba(31,42,36,0.06);
          animation: fadeUp 0.5s ease both;
        }

        .results-header {
          margin-bottom: 20px;
          padding-bottom: 18px;
          border-bottom: 1px solid var(--border);
        }

        .results-title {
          font-size: 1.5rem;
          font-weight: 700;
          color: var(--text);
          margin-bottom: 12px;
        }

        .results-meta { display: flex; flex-wrap: wrap; gap: 8px; }
        .meta-chip {
          font-size: 12.5px;
          color: var(--brand-darker);
          background: var(--brand-soft);
          border: 1px solid rgba(0,200,83,0.3);
          padding: 5px 12px;
          border-radius: 999px;
          font-weight: 600;
        }

        .table-container { overflow-x: auto; border-radius: 12px; }

        .results-table {
          width: 100%;
          border-collapse: separate;
          border-spacing: 0;
          margin-top: 6px;
        }

        .results-table th {
          background: var(--surface-alt);
          font-weight: 700;
          color: var(--muted);
          text-transform: uppercase;
          font-size: 11.5px;
          letter-spacing: 0.06em;
          padding: 13px 14px;
          text-align: left;
          border-bottom: 1px solid var(--border);
        }

        .results-table td {
          padding: 14px;
          text-align: left;
          border-bottom: 1px solid var(--divider);
          color: var(--text);
          font-size: 14px;
          vertical-align: top;
        }

        .results-table tbody tr.row-main { transition: background 0.15s; }
        .results-table tbody tr.row-main:hover { background: var(--row-hover); }

        .cat-badge {
          display: inline-flex;
          align-items: center;
          padding: 4px 12px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          border: 1px solid transparent;
          text-transform: capitalize;
        }
        .category-positive { color: #1f8a4c; background: #e6f6ec; border-color: #b7e4c7; }
        .category-negative { color: #c0392b; background: #fdecea; border-color: #f5c2be; }
        .category-edge { color: #b8860b; background: #fcf3d9; border-color: #f0dca0; }
        .category-authorization { color: #7d3cc0; background: #f3e9fb; border-color: #ddc6f2; }
        .category-non-functional { color: #2b6cb0; background: #e7f0fa; border-color: #c0d8f0; }

        .test-case-id {
          cursor: pointer;
          color: var(--brand-darker);
          font-weight: 700;
          padding: 6px 10px;
          border-radius: 8px;
          transition: background-color 0.2s;
          display: inline-flex;
          align-items: center;
          gap: 8px;
        }
        .test-case-id:hover { background: var(--brand-soft); }
        .test-case-id.expanded { background: var(--brand-soft); }

        .expand-icon {
          font-size: 9px;
          transition: transform 0.2s;
          color: var(--muted);
        }
        .expand-icon.expanded { transform: rotate(90deg); color: var(--brand-dark); }

        .expanded-details {
          margin-top: 8px;
          background: var(--surface-alt);
          border: 1px solid var(--border);
          border-radius: 12px;
          padding: 20px;
          animation: fadeUp 0.3s ease both;
        }

        .details-title { margin-bottom: 16px; color: var(--text); font-size: 15px; font-weight: 700; }

        .step-item {
          background: var(--surface-raised);
          border: 1px solid var(--border);
          border-radius: 10px;
          padding: 14px;
          margin-bottom: 10px;
          transition: border-color 0.2s, box-shadow 0.2s;
        }
        .step-item:hover {
          border-color: var(--brand);
          box-shadow: 0 4px 12px rgba(0,200,83,0.15);
        }

        .step-header {
          display: grid;
          grid-template-columns: 70px 1fr 1fr 1fr;
          gap: 15px;
          align-items: start;
        }

        .step-id {
          font-weight: 700;
          color: #fff;
          background: linear-gradient(120deg, var(--brand), var(--brand-dark));
          padding: 5px 8px;
          border-radius: 8px;
          text-align: center;
          font-size: 12px;
        }
        .step-description { color: var(--text); line-height: 1.5; font-size: 13.5px; }
        .step-test-data { color: var(--muted); font-style: italic; font-size: 13px; }
        .step-expected { color: #1f8a4c; font-weight: 500; font-size: 13px; }

        .step-labels {
          display: grid;
          grid-template-columns: 70px 1fr 1fr 1fr;
          gap: 15px;
          margin-bottom: 12px;
          font-weight: 700;
          color: var(--muted);
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.06em;
        }
      `}</style>

      <div className="theme-toggle-wrap">
        <span className="theme-toggle-label">
          Dark mode -{' '}
          <span className={theme === 'dark' ? 'state-on' : 'state-off'}>
            {theme === 'dark' ? 'ON' : 'OFF'}
          </span>
        </span>
        <button
          type="button"
          className="theme-toggle"
          onClick={() => setTheme(prev => (prev === 'dark' ? 'light' : 'dark'))}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          aria-pressed={theme === 'dark'}
          title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        >
          {theme === 'dark' ? '☀️' : '🌙'}
        </button>
      </div>

      <div className="container">
        <div className="header">
          <span className="badge-pill">
            <span className="badge-dot"></span>
            AI-Powered Test Generation
          </span>
          <h1 className="title">User Story to <span className="accent">Tests</span></h1>
          <p className="subtitle">Turn user stories into comprehensive, structured test cases in seconds.</p>
        </div>

        <div className="workspace">
          <div className="workspace-toolbar">
            {jiraConnection && (
              <span className="jira-connected-label" role="status">
                Connected to Jira as {jiraConnection.displayName}
              </span>
            )}
            {resetMessage && <span className="reset-message" role="status">{resetMessage}</span>}
            <button
              type="button"
              className="jira-connect-btn"
              onClick={handleConnectJira}
              disabled={isJiraLoading}
            >
              {isJiraLoading ? 'Connecting...' : jiraConnection ? 'Refresh Jira' : 'Connect JIRA'}
            </button>
            <button
              type="button"
              className="reset-btn"
              onClick={handleReset}
              disabled={isLoading}
            >
              Reset
            </button>
          </div>

          <form onSubmit={handleSubmit} className="form-container">
            <div className="form-group">
              <label htmlFor="storyTitle" className="form-label">
                Story Title <span className="req">*</span>
              </label>
              <input
                type="text"
                id="storyTitle"
                className="form-input"
                value={formData.storyTitle}
                onChange={(e) => handleInputChange('storyTitle', e.target.value)}
                placeholder="Enter the user story title..."
                required
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="summary" className="form-label">
                Summary <span className="req">*</span>
              </label>
              <textarea
                id="summary"
                className="form-textarea"
                value={formData.summary}
                onChange={(e) => handleInputChange('summary', e.target.value)}
                placeholder="Enter a brief summary..."
                required
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="description" className="form-label">
                Description
              </label>
              <textarea
                id="description"
                className="form-textarea tall"
                value={formData.description}
                onChange={(e) => handleInputChange('description', e.target.value)}
                placeholder="Additional description (optional)..."
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="acceptanceCriteria" className="form-label">
                Acceptance Criteria <span className="req">*</span>
              </label>
              <textarea
                id="acceptanceCriteria"
                className="form-textarea tall"
                value={formData.acceptanceCriteria}
                onChange={(e) => handleInputChange('acceptanceCriteria', e.target.value)}
                placeholder="Enter the acceptance criteria..."
                required
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <div className="form-group">
              <label htmlFor="additionalInfo" className="form-label">
                Additional Info
              </label>
              <textarea
                id="additionalInfo"
                className="form-textarea"
                value={formData.additionalInfo}
                onChange={(e) => handleInputChange('additionalInfo', e.target.value)}
                placeholder="Any additional information (optional)..."
                spellCheck={false}
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
              />
            </div>

            <button
              type="submit"
              className="submit-btn"
              disabled={isLoading}
            >
              {isLoading && <span className="btn-spinner"></span>}
              {isLoading ? 'Generating...' : '✨ Generate Test Cases'}
            </button>
          </form>

          <div className="output-col">
              {jiraError && (
                <div className="error-banner" role="alert">
                  <span>⚠️</span>
                  {jiraError}
                </div>
              )}

              {jiraConnection && (
                <section className="jira-picker" aria-label="Jira story picker">
                  <div className="jira-picker-header">
                    <h2 className="jira-picker-title">Jira Stories</h2>
                    <span className="jira-picker-status">
                      {isJiraLoading ? 'Loading Jira...' : `${jiraProjects.length} project(s)`}
                    </span>
                  </div>

                  <label htmlFor="jiraProject" className="jira-project-label">Project</label>
                  <select
                    id="jiraProject"
                    className="jira-project-select"
                    value={selectedJiraProject}
                    onChange={(event) => handleJiraProjectChange(event.target.value)}
                    disabled={isJiraLoading || jiraProjects.length === 0}
                  >
                    <option value="">{jiraProjects.length ? 'Select a project' : 'No accessible projects'}</option>
                    {jiraProjects.map(project => (
                      <option key={project.id} value={project.key}>
                        {project.key} - {project.name}
                      </option>
                    ))}
                  </select>

                  {selectedJiraProject && (
                    <div className="jira-story-list">
                      <h3 className="jira-story-list-title">Stories in {selectedJiraProject}</h3>
                      {jiraStories.map(story => (
                        <button
                          type="button"
                          key={story.key}
                          className={`jira-story-item ${selectedJiraStory === story.key ? 'selected' : ''}`}
                          onClick={() => handleSelectJiraStory(story)}
                          aria-pressed={selectedJiraStory === story.key}
                        >
                          <span className="jira-story-key">{story.key}</span>
                          <span className="jira-story-copy">
                            <span className="jira-story-summary">{story.summary}</span>
                            {story.description && (
                              <span className="jira-story-description">{story.description}</span>
                            )}
                          </span>
                        </button>
                      ))}
                      {!isJiraLoading && jiraStories.length === 0 && (
                        <p className="jira-story-empty">No Story issues found in this project.</p>
                      )}
                      {!jiraIsLastPage && (
                        <button
                          type="button"
                          className="jira-load-more"
                          onClick={handleLoadMoreJiraStories}
                          disabled={isJiraLoading}
                        >
                          {isJiraLoading ? 'Loading...' : 'Load more stories'}
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}

              {error && (
                <div className="error-banner">
                  <span>⚠️</span>
                  {error}
                </div>
              )}

              {isLoading && (
                <div className="loading">
                  <span className="big-spinner"></span>
                  Generating test cases...
                </div>
              )}

              {!isLoading && !results && !error && (
                <div className="placeholder-card">
                  <div className="placeholder-icon">🧪</div>
                  <div className="placeholder-title">Your test cases will appear here</div>
                  <p className="placeholder-text">
                    Fill in the story details on the left and hit Generate. We'll craft
                    positive, negative, edge, and more test cases for you.
                  </p>
                  <div className="placeholder-hints">
                    <span className="meta-chip">Positive</span>
                    <span className="meta-chip">Negative</span>
                    <span className="meta-chip">Edge</span>
                    <span className="meta-chip">Authorization</span>
                  </div>
                </div>
              )}

              {!isLoading && results && (
                <div className="results-container">
                  <div className="results-header">
                    <h2 className="results-title">Generated Test Cases</h2>
                    <div className="results-meta">
                      <span className="meta-chip">{results.cases.length} test case(s)</span>
                      {results.model && <span className="meta-chip">Model: {results.model}</span>}
                      {results.promptTokens > 0 && (
                        <span className="meta-chip">Tokens: {results.promptTokens + results.completionTokens}</span>
                      )}
                    </div>
                  </div>

                  <div className="table-container">
                    <table className="results-table">
                      <thead>
                        <tr>
                          <th>Test Case ID</th>
                          <th>Title</th>
                          <th>Category</th>
                          <th>Expected Result</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.cases.map((testCase: TestCase) => (
                          <>
                            <tr key={testCase.id} className="row-main">
                              <td>
                                <div
                                  className={`test-case-id ${expandedTestCases.has(testCase.id) ? 'expanded' : ''}`}
                                  onClick={() => toggleTestCaseExpansion(testCase.id)}
                                >
                                  <span className={`expand-icon ${expandedTestCases.has(testCase.id) ? 'expanded' : ''}`}>
                                    ▶
                                  </span>
                                  {testCase.id}
                                </div>
                              </td>
                              <td>{testCase.title}</td>
                              <td>
                                <span className={`cat-badge category-${testCase.category.toLowerCase()}`}>
                                  {testCase.category}
                                </span>
                              </td>
                              <td>{testCase.expectedResult}</td>
                            </tr>
                            {expandedTestCases.has(testCase.id) && (
                              <tr key={`${testCase.id}-details`}>
                                <td colSpan={4}>
                                  <div className="expanded-details">
                                    <h4 className="details-title">Test Steps for {testCase.id}</h4>
                                    <div className="step-labels">
                                      <div>Step ID</div>
                                      <div>Step Description</div>
                                      <div>Test Data</div>
                                      <div>Expected Result</div>
                                    </div>
                                    {testCase.steps.map((step, index) => (
                                      <div key={index} className="step-item">
                                        <div className="step-header">
                                          <div className="step-id">S{String(index + 1).padStart(2, '0')}</div>
                                          <div className="step-description">{step}</div>
                                          <div className="step-test-data">{testCase.testData || 'N/A'}</div>
                                          <div className="step-expected">
                                            {index === testCase.steps.length - 1 ? testCase.expectedResult : 'Step completed successfully'}
                                          </div>
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
        </div>
      </div>
    </div>
  )
}

export default App
