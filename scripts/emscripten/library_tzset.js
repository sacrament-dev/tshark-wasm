// Replaces Emscripten's _tzset_js, which copies the browser's long time zone
// name into tzname[]. That has room for six characters, so tshark printed
// arrival times such as "07:25:51 Japan " instead of "07:25:51 JST".
//
// Use the browser's short name when it's an abbreviation, and otherwise the
// numeric offset, as the tz database does for zones that have none. Whether
// there is an abbreviation depends on the browser's language: Asia/Tokyo is
// "JST" in Japanese and "GMT+9" in English, which becomes "+0900".
addToLibrary({
  _tzset_js__deps: ["$stringToUTF8"],
  _tzset_js: (timezone, daylight, std_name, dst_name) => {
    var year = new Date().getFullYear();
    var winter = new Date(year, 0, 1);
    var summer = new Date(year, 6, 1);
    var winterOffset = winter.getTimezoneOffset();
    var summerOffset = summer.getTimezoneOffset();

    {{{ makeSetValue('timezone', '0', 'Math.max(winterOffset, summerOffset) * 60', POINTER_TYPE) }}};
    {{{ makeSetValue('daylight', '0', 'Number(winterOffset != summerOffset)', 'i32') }}};

    var zoneName = (date) => {
      var part = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" })
        .formatToParts(date)
        .find((p) => p.type === "timeZoneName");
      if (part && /^[A-Z]{3,5}$/.test(part.value)) return part.value;
      var minutes = -date.getTimezoneOffset();
      var abs = Math.abs(minutes);
      var digits = String(Math.floor(abs / 60) * 100 + (abs % 60));
      return (minutes < 0 ? "-" : "+") + digits.padStart(4, "0");
    };
    // Standard time is the one with the larger offset west of UTC.
    var winterIsStandard = winterOffset >= summerOffset;
    stringToUTF8(zoneName(winterIsStandard ? winter : summer), std_name, {{{ cDefs.TZNAME_MAX + 1 }}});
    stringToUTF8(zoneName(winterIsStandard ? summer : winter), dst_name, {{{ cDefs.TZNAME_MAX + 1 }}});
  },
});
