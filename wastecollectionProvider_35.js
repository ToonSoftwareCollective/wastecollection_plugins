//<provider>35</provider><version>2.0.0</version><parms>"zipcode,housenr,ICSId"</parms>
//provider reinis.nl (new Scoop platform, november 2026). testdata: 3221LW 18
//
// Reinis no longer serves https://reinis.nl/ical/<number>. The calendar is now a tokenised iCal feed on
// website.scoopresident.com. This plugin finds it in this order:
//   1. a full calendar link in the "ICS Nr" field or in ICSUrl in wastecollection.userSettings.json
//      (reinis.nl/kalender -> "Toevoegen aan agenda" -> "Link kopieren"; webcal:// is accepted)
//   2. otherwise via zipcode + housenr: address lookup and the ical-subscription call of reinis.nl

	var reinisBase = "https://reinis.nl";

	function readCalendar(wasteZipcode, wasteHouseNr, extraDates, enableCreateICS, wasteICSId, wasteStreet, wasteStreetName, wasteCity, wasteFullICSUrl) {

		var link = calendarLink(wasteICSId);
		if (link == "") link = calendarLink(wasteFullICSUrl);

		if (link != "") {
			readFeed(link, extraDates, enableCreateICS);
		} else {
			resolveFeed(wasteZipcode, wasteHouseNr, extraDates, enableCreateICS);
		}
	}

	// returns a usable https link, or "" when the value is not a calendar link
	function calendarLink(value) {
		if (!value) return "";
		var link = ("" + value).trim();
		if (link.toLowerCase().indexOf("webcal://") == 0) link = "https://" + link.substring(9);
		if ((link.toLowerCase().indexOf("https://") != 0) && (link.toLowerCase().indexOf("http://") != 0)) return "";
		if (link.length < 20) return "";	// default value "https://" in the settings file
		return link;
	}

	function resolveFeed(wasteZipcode, wasteHouseNr, extraDates, enableCreateICS) {

		if (!wasteZipcode || !wasteHouseNr) {
			console.log("wastecollection reinis: no calendar link and no zipcode/housenr");
			return;
		}

		// load the site first so it can set its session cookie, the ical-subscription call needs it
		getRequest(reinisBase + "/kalender", function(status, text) {

			var lookupUrl = reinisBase + "/api/proxy/addresses/lookup?postcode=" + encodeURIComponent(wasteZipcode.replace(/ /g, "").toUpperCase()) +
				"&huisnummer=" + encodeURIComponent(("" + wasteHouseNr).trim()) + "&toevoeging=";

			getRequest(lookupUrl, function(status, text) {
				var addressId = "";
				try {
					addressId = JSON.parse(text).data.address.id;
				} catch (e) {
				}
				if (!addressId) {
					console.log("wastecollection reinis: address not found (status " + status + ")");
					return;
				}

				getRequest(reinisBase + "/api/proxy/pickups/ical-subscription?addressId=" + encodeURIComponent(addressId), function(status, text) {
					var feedUrl = "";
					try {
						feedUrl = JSON.parse(text).data.url;
					} catch (e) {
					}
					if (!feedUrl) {
						console.log("wastecollection reinis: no calendar link from reinis.nl (status " + status + "). Enter the link from reinis.nl/kalender -> Toevoegen aan agenda in the ICS Nr field.");
						return;
					}
					readFeed(feedUrl, extraDates, enableCreateICS);
				});
			});
		});
	}

	function getRequest(url, callback) {
		var xmlhttp = new XMLHttpRequest();
		xmlhttp.onreadystatechange = function() {
			if (xmlhttp.readyState == 4) {
				callback(xmlhttp.status, xmlhttp.responseText);
			}
		}
		xmlhttp.open("GET", url, true);
		xmlhttp.send();
	}

	function readFeed(feedUrl, extraDates, enableCreateICS) {

		getRequest(feedUrl, function(status, text) {
			if ((status != 200) || (text.indexOf("BEGIN:VCALENDAR") < 0)) {
				console.log("wastecollection reinis: calendar feed not available (status " + status + "), keeping the current dates");
				return;
			}

			var wasteDatesArray = parseICS(text);
			if (wasteDatesArray.length == 0) return;	// nothing parsed, keep the current dates file

			var wasteDatesString = "";
			var tmp = sortArray2(wasteDatesArray, extraDates);
			for (var i = 0; i < tmp.length; i++) {
				wasteDatesString = wasteDatesString + tmp[i] + "\n";
			}
			writeWasteDates(wasteDatesString, enableCreateICS);
		});
	}

	// returns ["YYYY-MM-DD,X", ...] from an iCal text
	function parseICS(text) {
		var result = [];
		var lines = text.replace(/\r\n[ \t]/g, "").split(/\r?\n/);	// unfold continuation lines first
		var date = "";
		var summary = "";

		for (var i = 0; i < lines.length; i++) {
			var line = lines[i];
			if (line.indexOf("BEGIN:VEVENT") == 0) {
				date = "";
				summary = "";
			} else if (line.indexOf("DTSTART") == 0) {
				var value = line.substring(line.indexOf(":") + 1);
				if (value.length >= 8) date = value.substring(0,4) + "-" + value.substring(4,6) + "-" + value.substring(6,8);
			} else if (line.indexOf("SUMMARY") == 0) {
				summary = line.substring(line.indexOf(":") + 1);
			} else if (line.indexOf("END:VEVENT") == 0) {
				if (date != "") result.push(date + "," + wasteTypeCode(summary));
			}
		}
		return result;
	}

	function wasteTypeCode(summary) {
		var name = summary.toLowerCase();
		if (name.indexOf("gft") > -1) return 3;
		if (name.indexOf("groente") > -1) return 3;
		if (name.indexOf("rest") > -1) return 0;
		if (name.indexOf("papier") > -1) return 2;
		if (name.indexOf("opk") > -1) return 2;
		if (name.indexOf("pmd") > -1) return 1;
		if (name.indexOf("plastic") > -1) return 1;
		if (name.indexOf("kerst") > -1) return "#";
		if (name.indexOf("textiel") > -1) return 5;
		if (name.indexOf("grof") > -1) return 8;
		if (name.indexOf("snoei") > -1) return 4;
		if (name.indexOf("tak") > -1) return 4;
		if (name.indexOf("chemisch") > -1) return 7;
		if (name.indexOf("kca") > -1) return 7;
		return "?";
	}

	function sortArray2(inputarray, extraDates) {

			var newArray = inputarray.concat(extraDates);
			newArray.sort();

			return newArray;
	}

	function writeWasteDates(wasteDatesString, enableCreateICS) {
   		var doc2 = new XMLHttpRequest();
   		doc2.open("PUT", "file:///var/volatile/tmp/wasteDates.txt");
		doc2.onreadystatechange=function() {
			if (doc2.readyState === 4){
				if (doc2.status === 0) {
					updateWasteIcon("no");
				}
			}
		}
   		doc2.send(wasteDatesString);

		// create ICS file for use in the calendar app when requested

		if (enableCreateICS) {
			var now = new Date();
			var stamp = now.getUTCFullYear() + pad2(now.getUTCMonth() + 1) + pad2(now.getUTCDate()) + "T" + pad2(now.getUTCHours()) + pad2(now.getUTCMinutes()) + pad2(now.getUTCSeconds()) + "Z";
			var outputICS = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Toon//wastecollection//NL\r\nCALSCALE:GREGORIAN\r\n";
			var tmpICS = wasteDatesString.split("\n");

			for (var i = 0; i < tmpICS.length; i++) {
				if (tmpICS[i].length > 10) {
					var icsDate = tmpICS[i].substring(0,4) + tmpICS[i].substring(5,7) + tmpICS[i].substring(8,10);
					outputICS = outputICS + "BEGIN:VEVENT\r\n";
					outputICS = outputICS + "UID:waste-" + icsDate + "-" + i + "@toon\r\n";
					outputICS = outputICS + "DTSTAMP:" + stamp + "\r\n";
					outputICS = outputICS + "DTSTART;VALUE=DATE:" + icsDate + "\r\n";
					outputICS = outputICS + "SUMMARY:" + wasteTypeFriendlyName(tmpICS[i].substring(11,12)) + "\r\n";
					outputICS = outputICS + "END:VEVENT\r\n";
				}
			}
			outputICS = outputICS + "END:VCALENDAR\r\n";
   			var doc3 = new XMLHttpRequest();
   			doc3.open("PUT", "file:///var/volatile/tmp/wasteDates.ics");
   			doc3.send(outputICS);
		}
	}

	function pad2(n) {
		return (n < 10) ? "0" + n : "" + n;
	}
