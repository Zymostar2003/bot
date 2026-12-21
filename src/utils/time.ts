import moment from 'moment';

/**
 * Function that converts a numerical epoch value into a Moment instance
 */
const epochToMoment = (epoch: number) => moment.unix(epoch).utc();

/**
 * Function that takes a primitive type and converts it into a Moment instance
 */
export const toMoment = (value?: moment.MomentInput): moment.Moment => {
    if (!value || !moment(value).isValid()) return moment().utc(); // returns 'now' moment object
    if (moment.isMoment(value) && value.isValid() && value.isUTC()) return value; // returns if already a moment object
    if (typeof value === 'number') return epochToMoment(value); // returns epochToMoment() if not a date

    return moment.utc(value);
};

export const DATE_TIME_FORMAT_WITH_GMT = 'YYYY-MM-DD HH:mm:ss [GMT]';
export const DATE_TIME_FORMAT_WITH_OFFSET = 'YYYY-MM-DD HH:mm:ss Z';
