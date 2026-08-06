cmake_minimum_required(VERSION 3.20)
project(emacs_ide_cpp_smoke LANGUAGES CXX)

enable_testing()
add_executable(cpp-smoke main.cpp)
target_compile_features(cpp-smoke PRIVATE cxx_std_20)
add_test(NAME cpp-smoke-test COMMAND cpp-smoke --self-test)
