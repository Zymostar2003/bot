import { DELTAPRIME_BOTS } from '@/pages/deltaprime-bots/bots';
import { loadBotIntoBuilder, workspaceXml } from '@/pages/deltaprime-bots/open-bot';
import { signalText } from './average-analysis';
import { configureDigitBot, isSameBot, TBotContract, TDigitContract } from './even-odd-bot';

export type TRiskManagerPick = {
    contract: TBotContract;
    barrier: number | null;
    symbol: string;
    market: string;
    submarket: string;
};

const RISE_FALL_NAME: Record<'CALL' | 'PUT', string> = { CALL: 'RISE', PUT: 'FALL' };

const pickName = ({ contract, barrier }: Pick<TRiskManagerPick, 'contract' | 'barrier'>) =>
    contract === 'CALL' || contract === 'PUT'
        ? RISE_FALL_NAME[contract]
        : signalText({ contract: contract as TDigitContract, barrier });

// Loads the Universal Risk Manager in Bot Builder, set to this pick (asset, contract, prediction). When Bot
// Builder already holds that bot, the user's copy is edited instead, so the Run once at start values they set
// (stake, martingale, take profit, stop loss…) stay as they are. Used by the Agent and the Scanner.
// `quiet`: no import toast (see loadBotIntoBuilder).
export const openRiskManagerBot = async (pick: TRiskManagerPick, { quiet = false } = {}) => {
    const bot = DELTAPRIME_BOTS.find(b => b.id === 'universal-risk-manager');
    if (!bot) throw new Error('The Universal Risk Manager bot is missing.');
    const template = await bot.loadXml();
    const current = workspaceXml();
    const xml = configureDigitBot(isSameBot(current, template) ? current! : template, pick);
    await loadBotIntoBuilder(xml, `${bot.name} (${pickName(pick)})`, { quiet });
};
