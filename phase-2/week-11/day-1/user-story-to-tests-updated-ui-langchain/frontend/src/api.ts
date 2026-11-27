import { GenerateRequest, GenerateResponse, JiraConnection, JiraProject, JiraStoryPage } from './types'

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8081/api'

export async function generateTests(request: GenerateRequest): Promise<GenerateResponse> {
  try {
    const response = await fetch(`${API_BASE_URL}/generate-tests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    })

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({ error: 'Unknown error' }))
      throw new Error(errorData.error || `HTTP error! status: ${response.status}`)
    }

    const data: GenerateResponse = await response.json()
    return data
  } catch (error) {
    console.error('Error generating tests:', error)
    throw error instanceof Error ? error : new Error('Unknown error occurred')
  }
}

async function jiraRequest<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}/jira${path}`)
  const data = await response.json().catch(() => ({ error: 'Unknown Jira error' }))

  if (!response.ok) {
    throw new Error(data.error || `Jira request failed with status ${response.status}`)
  }

  return data as T
}

export function connectJira(): Promise<JiraConnection> {
  return jiraRequest<JiraConnection>('/connection')
}

export async function getJiraProjects(): Promise<JiraProject[]> {
  const response = await jiraRequest<{ projects: JiraProject[] }>('/projects')
  return response.projects
}

export function getJiraStories(projectKey: string, nextPageToken?: string): Promise<JiraStoryPage> {
  const query = nextPageToken ? `?nextPageToken=${encodeURIComponent(nextPageToken)}` : ''
  return jiraRequest<JiraStoryPage>(`/projects/${encodeURIComponent(projectKey)}/stories${query}`)
}