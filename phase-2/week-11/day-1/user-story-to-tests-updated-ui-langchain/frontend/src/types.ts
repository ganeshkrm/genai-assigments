export interface GenerateRequest {
  storyTitle: string
  summary: string
  acceptanceCriteria: string
  description?: string
  additionalInfo?: string
}

export interface TestCase {
  id: string
  title: string
  steps: string[]
  testData?: string
  expectedResult: string
  category: string
}

export interface GenerateResponse {
  cases: TestCase[]
  model?: string
  promptTokens: number
  completionTokens: number
}

export interface JiraConnection {
  connected: boolean
  user: {
    accountId: string
    displayName: string
  }
}

export interface JiraProject {
  id: string
  key: string
  name: string
}

export interface JiraStory {
  key: string
  summary: string
  description: string
  acceptanceCriteria: string
}

export interface JiraStoryPage {
  issues: JiraStory[]
  nextPageToken?: string
  isLast: boolean
}