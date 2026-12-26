// The tests run in a US time zone, where midnight UTC is still the evening before,
// so a date read the wrong way shows up.
module.exports = async () => {
  process.env.TZ = "America/Chicago";
};
