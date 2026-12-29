Pod::Spec.new do |s|
  s.name           = 'Two42Credentials'
  s.version        = '0.1.0'
  s.summary        = 'Saves the two42 Messages key to the password app'
  s.description    = 'Saves a password for the app''s own web host to the password app the person has chosen, or to Apple''s own before iOS 26.2.'
  s.license        = 'MIT'
  s.author         = 'two42'
  s.homepage       = 'https://github.com/cwaits6/two42'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: 'https://github.com/cwaits6/two42.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = 'src/**/*.{h,m,swift}'
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
