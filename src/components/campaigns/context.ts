'use client';

import { createContext } from 'react';
import { defaultCampaignSettings } from '@/lib/campaigns/config';

export const CampaignContext = createContext(defaultCampaignSettings);

