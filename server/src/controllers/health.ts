import { Request, Response } from 'express';
import { asyncHandler } from '../middleware/errorHandler';
import { databaseStatus } from '../services/database';
import { livekitStatus } from '../services/livekit';
import config from '../config';

export const healthCheck = asyncHandler(async (req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    environment: process.env.NODE_ENV || 'development',
    version: process.env.npm_package_version || '1.0.0',
  });
});

export const readinessCheck = asyncHandler(async (req: Request, res: Response) => {
  const dbState = await databaseStatus();
  const checks = {
    database: dbState,
    livekit: livekitStatus().configured ? 'configured' : 'disabled',
    stt_deepgram: config.apiKeys.deepgram ? 'configured' : 'disabled',
    tts_cartesia: config.apiKeys.cartesia ? 'configured' : 'disabled',
    tts_sarvam: config.apiKeys.sarvam ? 'configured' : 'disabled',
    llm: (config.apiKeys.openrouter || config.apiKeys.openai || config.apiKeys.gemini || config.apiKeys.groq)
      ? 'configured'
      : 'disabled',
  };

  const allHealthy = dbState === 'ok' || dbState === 'disabled';

  res.status(allHealthy ? 200 : 503).json({
    status: allHealthy ? 'ready' : 'not_ready',
    checks,
    timestamp: new Date().toISOString(),
  });
});

export const livenessCheck = asyncHandler(async (req: Request, res: Response) => {
  res.json({ 
    status: 'alive', 
    timestamp: new Date().toISOString() 
  });
});
