const { queryOne } = require("./query-one");

const HOSPITAL_CLOSED_DATE_QUERY = `
  SELECT calendar_date
  FROM calendar_exceptions
  WHERE calendar_date = $1 AND exception_type = 'hospital_closed'
`;

function createSqlCalendarRepository(db) {
  return {
    async isHospitalClosed(calendarDate) {
      return (await queryOne(db, HOSPITAL_CLOSED_DATE_QUERY, [calendarDate])) !== null;
    },
  };
}

module.exports = { createSqlCalendarRepository, HOSPITAL_CLOSED_DATE_QUERY };
