import { storeSetting } from '@/utils/settings';

type TTourStatus = {
    key: string;
    toggle: string;
    type: string;
};

type TTourList = {
    [key: number]: string;
};

export const tour_type: TTourType = {
    key: 'onboard_tour',
};

export type TTourType = Pick<TTourStatus, 'key'>;

export const highlightLoadModalButton = (tour_active: string, step: number) => {
    const el_ref = document.querySelector('#db-toolbar__import-button');
    if (tour_active && step === 1) {
        el_ref?.classList.add('dbot-tour-blink');
    } else {
        el_ref?.classList.remove('dbot-tour-blink');
    }
};

export const setTourSettings = (param: number, type: string) => {
    return storeSetting(type, param);
};

export const tour_list: TTourList = Object.freeze({
    0: 'onboarding',
    1: 'bot_builder',
});
