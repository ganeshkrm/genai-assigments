import React from 'react';
import { Box, Paper, Typography, Button, Stack } from '@mui/material';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import ApiIcon from '@mui/icons-material/Api';

const DOCS_URL = 'http://localhost:3001/api/docs/';

/**
 * API Docs page — embeds the backend Swagger UI (served at /api/docs) so all
 * endpoints can be browsed and tried from inside the app. Read-only reference.
 */
export default function ApiDocs() {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 160px)', minHeight: 500, gap: 1.5 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap' }}>
        <ApiIcon color="primary" />
        <Typography variant="h6" sx={{ fontWeight: 700 }}>API Docs</Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary', flex: 1 }}>
          Interactive reference for all backend endpoints (Swagger UI).
        </Typography>
        <Button size="small" variant="outlined" endIcon={<OpenInNewIcon />} href={DOCS_URL} target="_blank" rel="noopener noreferrer">
          Open in new tab
        </Button>
      </Stack>
      <Paper variant="outlined" sx={{ flex: 1, overflow: 'hidden', borderRadius: 2 }}>
        <Box
          component="iframe"
          title="API Docs"
          src={DOCS_URL}
          sx={{ width: '100%', height: '100%', border: 'none', display: 'block', bgcolor: '#fff' }}
        />
      </Paper>
    </Box>
  );
}
