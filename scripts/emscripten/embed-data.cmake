# Puts Wireshark's data files (RADIUS and Diameter dictionaries, DTDs, ...)
# into the programs that dissect packets, at the path set in path_config.h.in.
# text2pcap doesn't need them.
#
# Read by CMake through CMAKE_PROJECT_wireshark_INCLUDE. The targets don't
# exist yet at that point, so this waits until the end of CMakeLists.txt.
function(embed_wireshark_data)
	foreach(_target tshark sharkd)
		add_dependencies(${_target} copy_data_files)
		target_link_options(${_target} PRIVATE
			"SHELL:--embed-file ${WIRESHARK_DATAFILE_DIR}@/wireshark")
	endforeach()
endfunction()

cmake_language(DEFER CALL embed_wireshark_data)
